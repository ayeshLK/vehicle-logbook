// Copyright 2026 Ayesh Almeida
//
// Licensed under the Apache License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
//     http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.

/**
 * Decides whether a request is addressed to this app: its Host must be one of this computer's own names (or a name the owner
 * has deliberately added), and, if a browser attached an Origin, that origin must be one of them too. Browser pages on other
 * sites always send their own Origin on cross-site writes, so they fail here, and so does a rebinding attack that points a
 * hostile hostname at this computer.
 */
const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];

function hostnameOf(hostHeader: string): string {
  // "[::1]:3000" -> "[::1]"; "127.0.0.1:3000" -> "127.0.0.1"
  return hostHeader.startsWith("[") ? hostHeader.slice(0, hostHeader.indexOf("]") + 1) : (hostHeader.split(":")[0] ?? "");
}

/**
 * Reads the ALLOWED_HOSTS setting: a comma-separated list of extra host names or addresses (no ports, no wildcards).
 * Throws with a message naming the bad entry, so a typo stops the app instead of silently widening or narrowing access.
 */
export function parseAllowedHosts(value: string | undefined): string[] {
  const entries = (value ?? "").split(",").map((s) => s.trim().toLowerCase()).filter((s) => s !== "");
  for (const entry of entries) {
    if (entry.includes("*")) throw new Error(`ALLOWED_HOSTS entry "${entry}": wildcards are not supported; list each host name.`);
    if (!/^(\[[0-9a-f:]+\]|[a-z0-9]([a-z0-9.-]*[a-z0-9])?)$/.test(entry)) {
      throw new Error(`ALLOWED_HOSTS entry "${entry}" is not a host name or address (give names only, without a port or a scheme).`);
    }
  }
  return entries;
}

/** Whether an address (a bind or publish address) can only be reached from this computer. */
export function isLoopbackAddress(address: string | undefined): boolean {
  const a = (address ?? "").trim().toLowerCase();
  return a === "localhost" || a === "::1" || a === "[::1]" || /^127(\.\d{1,3}){3}$/.test(a);
}

/**
 * The rule behind "extra host names need a sign-in": it is about who can reach the logbook, not about the names. Returns the
 * message to stop with, or null when starting is fine. Extra names are fine without a password while the logbook is reachable
 * only from this computer; once it is open to a network they need the sign-in, unless the owner says they trust that network.
 * `reachableOn` is the address the logbook is published or bound on.
 */
export function exposureProblem(options: { allowedHosts: string[]; signInOn: boolean; reachableOn: string; override: boolean }): string | null {
  if (options.allowedHosts.length === 0 || options.signInOn || options.override || isLoopbackAddress(options.reachableOn)) return null;
  return (
    `The logbook is open to the network (published on ${options.reachableOn || "all addresses"}) and answers to extra host names (${options.allowedHosts.join(", ")}) without a sign-in: ` +
    "anyone on the network could read, change or export your records.\n" +
    "Set LOGBOOK_PASSWORD (at least 12 characters) to require sign-in, keep it reachable from this computer only, or set ALLOW_INSECURE_NETWORK=true only on a network you fully trust."
  );
}

/** A check for requests, accepting this computer's own names plus any extra hosts given. */
export function createRequestGuard(extraHosts: string[] = []): (host: string | undefined, origin: string | undefined) => boolean {
  const allowed = new Set([...LOCAL_HOSTS, ...extraHosts.map((h) => h.toLowerCase())]);
  return (host, origin) => {
    if (!host || !allowed.has(hostnameOf(host.toLowerCase()))) return false;
    if (origin === undefined || origin === "null") return origin === undefined;
    try {
      return allowed.has(hostnameOf(new URL(origin).host.toLowerCase()));
    } catch {
      return false;
    }
  };
}

export const isLocalRequest = createRequestGuard();
