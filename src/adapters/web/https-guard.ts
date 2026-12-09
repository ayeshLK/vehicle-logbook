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

// Anything that reaches the app under a name other than this computer's own must arrive over HTTPS. Requests to localhost,
// 127.0.0.1 and [::1] never leave the machine, so plain HTTP is fine there.
import type { Context, MiddlewareHandler } from "hono";

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);

function hostnameOf(hostHeader: string): string {
  return hostHeader.startsWith("[") ? hostHeader.slice(0, hostHeader.indexOf("]") + 1) : (hostHeader.split(":")[0] ?? "");
}

export const isLoopbackHost = (host: string | undefined): boolean => host !== undefined && LOOPBACK.has(hostnameOf(host.toLowerCase()));

/** Whether the request came in over HTTPS, directly or (when a proxy is trusted) as reported by it. */
export function isHttpsRequest(c: Context, trustProxy: boolean): boolean {
  if (new URL(c.req.url).protocol === "https:") return true;
  return trustProxy && c.req.header("x-forwarded-proto")?.split(",")[0]?.trim().toLowerCase() === "https";
}

/**
 * Refuses a request that is not for this computer's own name and not over HTTPS. `allowPlainHttp` is the owner's explicit
 * decision to accept that risk (a network they fully trust).
 */
export function createHttpsGuard(options: { trustProxy: boolean; allowPlainHttp: boolean }): MiddlewareHandler {
  return async (c, next) => {
    if (options.allowPlainHttp || isLoopbackHost(c.req.header("host")) || isHttpsRequest(c, options.trustProxy)) return next();
    const message = "This address must be used over HTTPS. Use the logbook's HTTPS address (see docs/docker.md), or the plain-HTTP address on this computer.";
    const wantsHtml = (c.req.header("accept") ?? "").includes("text/html");
    return wantsHtml ? c.text(message, 403) : c.json({ error: "https_required", message }, 403);
  };
}
