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

import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { createHttpsGuard, isLoopbackHost } from "../../src/adapters/web/https-guard.js";

function app(options: { trustProxy?: boolean; allowPlainHttp?: boolean } = {}) {
  const hono = new Hono();
  hono.use("*", createHttpsGuard({ trustProxy: options.trustProxy === true, allowPlainHttp: options.allowPlainHttp === true }));
  hono.get("/api/x", (c) => c.json({ ok: true }));
  return hono;
}
const get = (a: Hono, host: string, headers: Record<string, string> = {}, url = "http://app/api/x") => a.request(url, { headers: { host, ...headers } });

describe("HTTPS for anything beyond this computer", () => {
  it("lets this computer's own names through over plain HTTP", async () => {
    for (const host of ["localhost:3000", "127.0.0.1:3000", "[::1]:3000", "LOCALHOST"]) expect((await get(app(), host)).status, host).toBe(200);
    expect(isLoopbackHost("127.0.0.1:8080")).toBe(true);
    expect(isLoopbackHost("logbook.home")).toBe(false);
    expect(isLoopbackHost(undefined)).toBe(false);
  });

  it("refuses any other name over plain HTTP, with a reason a person can act on", async () => {
    const response = await get(app(), "logbook.home:3000");
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: "https_required", message: expect.stringContaining("over HTTPS") });
    const page = await get(app(), "192.168.1.20", { accept: "text/html" });
    expect(page.status).toBe(403);
    expect(await page.text()).toContain("over HTTPS");
  });

  it("accepts another name over HTTPS, directly or as reported by a trusted proxy", async () => {
    expect((await get(app(), "logbook.home", {}, "https://logbook.home/api/x")).status).toBe(200);
    expect((await get(app({ trustProxy: true }), "logbook.home", { "x-forwarded-proto": "https" })).status).toBe(200);
    expect((await get(app({ trustProxy: true }), "logbook.home", { "x-forwarded-proto": "https, http" })).status).toBe(200);
  });

  it("does not believe a forwarded protocol unless a proxy is trusted, or when it says http", async () => {
    expect((await get(app({ trustProxy: false }), "logbook.home", { "x-forwarded-proto": "https" })).status).toBe(403);
    expect((await get(app({ trustProxy: true }), "logbook.home", { "x-forwarded-proto": "http" })).status).toBe(403);
    expect((await get(app({ trustProxy: true }), "logbook.home")).status).toBe(403);
  });

  it("can be relaxed only by the owner's explicit setting", async () => {
    expect((await get(app({ allowPlainHttp: true }), "logbook.home")).status).toBe(200);
  });
});
