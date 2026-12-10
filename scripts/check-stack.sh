#!/usr/bin/env bash
# Copyright 2026 Ayesh Almeida
#
# Licensed under the Apache License, Version 2.0 (the "License");
# you may not use this file except in compliance with the License.
# You may obtain a copy of the License at
#
#     http://www.apache.org/licenses/LICENSE-2.0
#
# Unless required by applicable law or agreed to in writing, software
# distributed under the License is distributed on an "AS IS" BASIS,
# WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
# See the License for the specific language governing permissions and
# limitations under the License.

# Checks a running Docker deployment the way a user meets it: only the TLS port is published, the certificate verifies against the
# exported root and not without it, other names are refused, the logbook runs as a normal user with no way out and passes its own
# integrity check, and (with WITH_AGENT=1) the agent endpoint answers over TLS with certificate checking on.
#
# Run it after `docker compose up -d --wait`, from the folder with the compose file (set COMPOSE_FILE if it is not docker-compose.yml).
#   TLS_PORT   the published TLS port (default 8443)
#   WITH_AGENT set to 1 to also run the agent smoke test (needs Node and `npm ci`)
set -euo pipefail

port="${TLS_PORT:-8443}"
dir="$(mktemp -d)"
trap 'rm -rf "$dir"' EXIT
ok() { echo "ok: $*"; }
fail() { echo "FAILED: $*" >&2; exit 1; }

# Only the TLS port is published to the host, and only by Caddy.
published="$(docker compose ps --format json | jq -rs 'flatten | .[] | .Service as $s | (.Publishers // [])[] | select(.PublishedPort != 0) | "\($s) \(.PublishedPort)"' | sort -u)"
[ "$published" = "caddy $port" ] || fail "expected only 'caddy $port' to be published, found: ${published:-nothing}"
ok "only the TLS port is published ($published)"

# The root certificate, exported the way the guide says (Caddy writes it a moment after it starts).
for _ in $(seq 1 15); do
  docker compose cp caddy:/data/caddy/pki/authorities/local/root.crt "$dir/root.crt" >/dev/null 2>&1 && break
  sleep 2
done
[ -s "$dir/root.crt" ] || fail "could not export the root certificate"
ok "root certificate exported"

# The fingerprint commands in the guide agree.
mine="$(openssl x509 -in "$dir/root.crt" -noout -fingerprint -sha256)"
theirs="$(docker compose exec -T caddy cat /data/caddy/pki/authorities/local/root.crt | openssl x509 -noout -fingerprint -sha256)"
[ "$mine" = "$theirs" ] || fail "the exported root does not match the running one"
ok "root fingerprint matches ($mine)"

# Verified TLS, by the default name and by localhost. Caddy accepts connections a moment before its first certificate is ready.
tls() { curl --fail --silent --show-error --cacert "$dir/root.crt" --resolve "logbook.home.arpa:$port:127.0.0.1" --retry 10 --retry-all-errors --retry-delay 1 "$@"; }
tls "https://logbook.home.arpa:$port/api/health" >/dev/null || fail "the default name does not answer over verified TLS"
ok "https://logbook.home.arpa:$port answers with the root trusted"
tls "https://localhost:$port/api/health" >/dev/null || fail "localhost does not answer over verified TLS"
ok "https://localhost:$port answers with the root trusted"

# Without the root the certificate is rejected.
if curl --fail --silent --max-time 10 "https://localhost:$port/api/health" >/dev/null 2>&1; then fail "the certificate was accepted without the root"; fi
ok "the certificate is rejected without the root"

# A request for a name that is not listed is refused.
code="$(curl --silent --output /dev/null --write-out '%{http_code}' --cacert "$dir/root.crt" --resolve "logbook.home.arpa:$port:127.0.0.1" -H 'Host: evil.test' "https://logbook.home.arpa:$port/api/health")"
[ "$code" = "421" ] || fail "a foreign Host header got $code, expected 421"
ok "a foreign Host header is refused (421)"

# The logbook itself.
[ "$(docker compose exec -T logbook id -u)" = "1000" ] || fail "the logbook is not running as user 1000"
ok "the logbook runs as a non-root user"
docker compose exec -T logbook logbook check >/dev/null || fail "the integrity check failed"
ok "the integrity check passes"
if docker compose exec -T logbook node -e "fetch('https://example.com',{signal:AbortSignal.timeout(8000)}).then(()=>process.exit(0),()=>process.exit(1))" >/dev/null 2>&1; then
  fail "the logbook can reach the internet"
fi
ok "the logbook has no way out to the internet"

if [ "${WITH_AGENT:-0}" = "1" ]; then
  token="$(tls --request POST "https://localhost:$port/api/agent/token" | jq -r .token)"
  [ -n "$token" ] && [ "$token" != "null" ] || fail "could not create an agent token"
  NODE_EXTRA_CA_CERTS="$dir/root.crt" AGENT_URL="https://localhost:$port/mcp" AGENT_TOKEN="$token" npx tsx scripts/agent-smoke.mts >/dev/null \
    || fail "the agent smoke test failed over TLS"
  ok "the agent endpoint works over TLS with certificate checking on"
  code="$(curl --silent --output /dev/null --write-out '%{http_code}' --cacert "$dir/root.crt" -X POST -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' "https://localhost:$port/mcp")"
  [ "$code" = "401" ] || fail "the agent endpoint without a token got $code, expected 401"
  ok "the agent endpoint refuses a call without a token (401)"
fi

echo "All checks passed."
