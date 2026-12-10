# Tasks

## 1. Spike: can the TLS port be 443?

- [x] 1.1 On the owner's container runtime (Rancher Desktop on macOS), start a throwaway container that publishes host port 443 on 127.0.0.1 and verify a request to it from the host succeeds; record the result and any setting or right that was needed in design.md (decision D6) (Result: 444 binds without extra rights; 443 is owned by Rancher Desktop's Kubernetes ingress and silently shadows the container, see design D6.)
- [x] 1.2 If 443 cannot be bound without unreasonable steps, change the default to 8443 in design.md, the spec's "Standard HTTPS port by default" requirement and this task list before going on, and verify `openspec validate https-only-deployment --strict` still passes (Done: default is now 8443 in the proposal, design, spec and task 4.3.)

## 2. Sign-in follows exposure (application)

- [x] 2.1 Pass the address the TLS port is published on from the compose files to the application, and change the startup refusal so an extra allowed host without a password is refused only when that address is not loopback; verify unit tests for: default (loopback, no password) starts, wide address without password refuses with the explanatory message, wide address with a 12+ character password starts, and the explicit override still works
- [x] 2.2 Update the configuration table in README.md and docs/docker.md for the changed rule and verify the described behaviour matches a manual run of each case

## 3. Compose: private network and one published port

- [x] 3.1 In docker-compose.yml, publish only the TLS port, put the logbook on an internal-only network shared with Caddy, give Caddy a second network for the published port, and remove the plain-HTTP port; verify `docker compose config` is valid and a connection to the old plain port on the host is refused
- [x] 3.2 Make the same changes in docker-compose-dev.yml and verify the compose-agreement check in CI's container job still passes (run its comparison locally)
- [x] 3.3 Verify the spec's isolation scenarios against the running stack: a container outside the deployment cannot connect to the logbook, and with outbound access unavailable the logbook starts, serves, makes a verified backup and passes its integrity check (`logbook check`); fix anything that needs outbound access
- [x] 3.4 Verify the host exposes only the TLS port by listing the published ports of the running stack (`docker compose ps`/`docker compose port`) and checking the loopback-only default and the wide-address option

## 4. Name and certificate

- [x] 4.1 Make `logbook.home.arpa` the default value of the hosts setting, feeding Caddy's site names and the application's host allow-list from that one setting, in both compose files; verify with `openssl s_client` that the served certificate covers the name and `localhost`
- [x] 4.2 Verify an unknown name is refused, a plain request addressed to the deployment name is refused with the HTTPS-required message (send it from inside the logbook container), and that adding a name to the setting adds it to both the certificate and the allow-list
- [x] 4.3 Make 8443 the default TLS port (task 1.2 decided against 443), keeping it configurable; verify the default address works at `https://logbook.home.arpa:8443`, a custom port serves on that port only, and 443 gives a port-free address on a host where it is free (a free privileged port such as 444 can stand in for the check on a host whose 443 is taken)

## 5. Agent endpoint over TLS

- [x] 5.1 Update `scripts/agent-smoke.mts` to default to the TLS address and to work with a root certificate file supplied through the standard Node variable; verify it passes against the running stack with the exported root
- [x] 5.2 Verify the spec scenarios: with the root trusted the call succeeds with verification on, without it the connection fails on the certificate, and without a token it is refused over TLS
- [x] 5.3 Update docs/agent.md with the TLS address and how each kind of agent host is made to trust the root (operating-system trust, or the host's certificate setting); verify the steps by following them on this machine with at least one real agent host the owner uses, and record which hosts were tried

## 6. Documentation

- [x] 6.1 Rewrite the start section of docs/docker.md and the Docker quick start in README.md around `https://logbook.home.arpa`: the hosts entry for macOS, Linux and Windows, how other devices get the name (router DNS or their own hosts entry), exporting the root and checking its fingerprint, and a troubleshooting note that a `404 page not found` from another server on the TLS port means something else owns that port (for example a container runtime's own ingress on 443); verify by following it on this machine from a stack with no existing trust (Done on the owner's Mac through the hosts entry, starting the stack, exporting the root and comparing fingerprints; installing the root in a browser or keychain was left out on purpose, see 8.3.)
- [x] 6.2 Label the non-Docker runs (`npm start`, the demo, the dev server) as plain HTTP for development, bound to loopback, in README.md and docs/usage.md; verify a search for the old plain address finds only development contexts and that a direct run listens on 127.0.0.1 only
- [x] 6.3 Update docs/releasing.md and docs/docker.md "What has been tested" to match, and verify no document still tells a user to use the removed plain port

## 7. CI and release checks

- [x] 7.1 Change the CI container job's health checks to the TLS address, using the root exported from the Caddy container and a name resolution flag, so the trust path is exercised; verify the job passes on a pull request
- [ ] 7.2 Change the release workflow's post-publish check the same way and add the agent smoke test over TLS if it can obtain a token in CI; verify with actionlint and the next release run _(Not done when this change was archived: the release workflow's new post-publish TLS check had not yet run on a real release. Not tracked in a GitHub issue yet.)_
- [x] 7.3 Confirm the existing folder-mount check in CI still passes (it runs the image directly, not through the proxy)

## 8. End-to-end check

- [x] 8.1 Follow the finished guide on this machine (hosts entry, start the stack, export the root), then connect the owner's real agent hosts over TLS and verify a call succeeds (Done with Claude Code and Codex; the browser-trust half of the original task moved to 8.3.)
- [x] 8.2 Run the full test suite, type checks, licence check and `openspec validate https-only-deployment --strict`, and verify all pass
- [ ] 8.3 Install the exported root in a browser (or the owner's keychain) and verify `https://logbook.home.arpa:8443` loads with no warning and the padlock names the Caddy authority as issuer. Deferred by the owner on 2026-12-10 as a minor detail for now; the "A new device" scenario in the spec covers it, so this stays open _(Not done when this change was archived; deferred by the owner. Not tracked in a GitHub issue yet.)_

## Workflow follow-up

- Release through the normal process (a breaking change in a 0.x version) and note the new address and hosts-entry step in the release notes.
- Archive the change once the checks above are done.
