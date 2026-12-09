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
 * True when a request names this computer as its host, and, if a browser attached an Origin, that origin is this
 * computer too. Browser pages on other sites always send their own Origin on cross-site writes, so they fail here.
 */
const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

function hostnameOf(hostHeader: string): string {
  // "[::1]:3000" -> "[::1]"; "127.0.0.1:3000" -> "127.0.0.1"
  return hostHeader.startsWith("[") ? hostHeader.slice(0, hostHeader.indexOf("]") + 1) : (hostHeader.split(":")[0] ?? "");
}

export function isLocalRequest(host: string | undefined, origin: string | undefined): boolean {
  if (!host || !LOCAL_HOSTS.has(hostnameOf(host.toLowerCase()))) return false;
  if (origin === undefined || origin === "null") return origin === undefined;
  try {
    return LOCAL_HOSTS.has(hostnameOf(new URL(origin).host.toLowerCase()));
  } catch {
    return false;
  }
}
