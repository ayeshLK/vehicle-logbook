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

import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import { afterEach, describe, expect, it } from "vitest";
import { COOKIE_NAME, createAuth, readLoginPassword, safeNext } from "../../src/adapters/web/auth.js";

const PASSWORD = "correct horse battery";
const dirs: string[] = [];
afterEach(async () => {
  while (dirs.length) await rm(dirs.pop()!, { recursive: true, force: true });
});

async function tempDir() {
  const dir = await mkdtemp(join(tmpdir(), "logbook-auth-"));
  dirs.push(dir);
  return dir;
}

interface Harness {
  app: Hono;
  clock: { t: number };
  dataDir: string;
  /** A request from a client at the given address. */
  call(path: string, init?: RequestInit, address?: string): Promise<Response>;
  login(password: string, extra?: { next?: string; address?: string; headers?: Record<string, string>; url?: string }): Promise<Response>;
}

async function build(options: { password?: string; dataDir?: string; trustProxy?: boolean; clock?: { t: number } } = {}): Promise<Harness> {
  const dataDir = options.dataDir ?? (await tempDir());
  const clock = options.clock ?? { t: Date.parse("2026-03-01T12:00:00Z") };
  const auth = createAuth({ password: options.password ?? PASSWORD, dataDir, trustProxy: options.trustProxy === true, now: () => clock.t });
  const app = new Hono();
  app.use("*", auth.middleware);
  app.route("/", auth.routes);
  app.get("/api/secret", (c) => c.json({ secret: 42 }));
  app.get("/api/health", (c) => c.json({ status: "ok" }));
  app.all("/mcp", (c) => c.json({ agent: true }));
  app.get("/", (c) => c.text("the screens"));
  app.post("/api/things", (c) => c.json({ created: true }));
  const call = (path: string, init: RequestInit = {}, address = "10.0.0.5") => Promise.resolve(app.request(path, init, { incoming: { socket: { remoteAddress: address } } }));
  const login = (password: string, extra: { next?: string; address?: string; headers?: Record<string, string>; url?: string } = {}) =>
    call(
      extra.url ?? "/login",
      { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", ...extra.headers }, body: new URLSearchParams({ password, next: extra.next ?? "/" }).toString() },
      extra.address,
    );
  return { app, clock, dataDir, call, login };
}

const cookieOf = (response: Response): string => {
  const header = response.headers.get("set-cookie") ?? "";
  return header.split(";")[0]!;
};
const withCookie = (cookie: string): RequestInit => ({ headers: { cookie } });

describe("what is open and what is closed", () => {
  it("shuts the data and the screens, and leaves the sign-in page, health check and agent endpoint open", async () => {
    const { call } = await build();
    expect((await call("/api/secret")).status).toBe(401);
    expect(await (await call("/api/secret")).json()).toMatchObject({ error: "unauthenticated" });
    expect((await call("/api/things", { method: "POST" })).status).toBe(401);

    const page = await call("/some/screen?x=1");
    expect(page.status).toBe(302);
    expect(page.headers.get("location")).toBe("/login?next=%2Fsome%2Fscreen%3Fx%3D1");

    expect((await call("/api/health")).status).toBe(200);
    expect((await call("/mcp", { method: "POST" })).status).toBe(200); // its own token protects it
    expect(await (await call("/api/auth/status")).json()).toEqual({ enabled: true, authenticated: false });
  });

  it("serves a self-contained sign-in page that cannot be framed or cached", async () => {
    const { call } = await build();
    const response = await call("/login?next=%2Ftrends");
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("content-security-policy")).toContain("default-src 'none'");
    expect(response.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    const html = await response.text();
    expect(html).toContain('type="password"');
    expect(html).toContain('autocomplete="current-password"');
    expect(html).toContain('value="/trends"');
  });

  it("escapes what it echoes into the page", async () => {
    const { call } = await build();
    const html = await (await call(`/login?next=${encodeURIComponent('/"><script>alert(1)</script>')}`)).text();
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&quot;&gt;&lt;script&gt;");
  });
});

describe("signing in", () => {
  it("refuses a wrong password with a message that gives nothing away, and sets no cookie", async () => {
    const { login } = await build();
    const response = await login("not the password");
    expect(response.status).toBe(401);
    expect(response.headers.get("set-cookie")).toBeNull();
    expect(await response.text()).toContain("That password is not right.");
    expect((await login("")).status).toBe(401);
    expect((await login("x".repeat(5000))).status).toBe(401); // too long to be tried
  });

  it("accepts the right password, sets a protected cookie, and lets the screens and data through", async () => {
    const { login, call } = await build();
    const response = await login(PASSWORD, { next: "/trends" });
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("/trends");
    const header = response.headers.get("set-cookie")!;
    expect(header).toContain(`${COOKIE_NAME}=`);
    expect(header).toContain("HttpOnly");
    expect(header).toContain("SameSite=Strict");
    expect(header).toContain("Path=/");
    expect(header).toContain(`Max-Age=${14 * 86400}`);
    expect(header).not.toContain("Secure"); // plain HTTP on a home network cannot carry it

    const cookie = cookieOf(response);
    expect((await call("/api/secret", withCookie(cookie))).status).toBe(200);
    expect(await (await call("/", withCookie(cookie))).text()).toBe("the screens");
    expect(await (await call("/api/auth/status", withCookie(cookie))).json()).toEqual({ enabled: true, authenticated: true });
    expect((await call("/login", withCookie(cookie))).status).toBe(302); // already signed in
  });

  it("marks the cookie Secure over HTTPS, directly or through a trusted proxy", async () => {
    const direct = await build();
    expect((await direct.login(PASSWORD, { url: "https://logbook.example/login" })).headers.get("set-cookie")).toContain("Secure");

    const proxied = await build({ trustProxy: true });
    expect((await proxied.login(PASSWORD, { headers: { "x-forwarded-proto": "https" } })).headers.get("set-cookie")).toContain("Secure");

    const untrusted = await build({ trustProxy: false });
    expect((await untrusted.login(PASSWORD, { headers: { "x-forwarded-proto": "https" } })).headers.get("set-cookie")).not.toContain("Secure");
  });

  it("never sends a signed-in person to another site", async () => {
    const { login } = await build();
    for (const next of ["//evil.example", "https://evil.example/x", "/\\evil.example", "evil", "/ok\r\nset-cookie: a=b"]) {
      expect((await login(PASSWORD, { next })).headers.get("location"), next).toBe("/");
    }
    expect((await login(PASSWORD, { next: "/insights?range=6" })).headers.get("location")).toBe("/insights?range=6");
    expect(safeNext(undefined)).toBe("/");
    expect(safeNext("/fine")).toBe("/fine");
  });
});

describe("the session cookie", () => {
  it("rejects a forged, altered or garbage cookie", async () => {
    const { login, call } = await build();
    const cookie = cookieOf(await login(PASSWORD));
    const [name, value] = cookie.split("=") as [string, string];
    const parts = value.split(".");
    const longerLife = `${name}=${[parts[0], String(Number(parts[1]) + 999999), parts[2]].join(".")}`;
    const wrongSignature = `${name}=${parts[0]}.${parts[1]}.${"A".repeat(parts[2]!.length)}`;
    for (const bad of [longerLife, wrongSignature, `${name}=garbage`, `${name}=v1.1.2`, `${name}=`, `other=${value}`]) {
      expect((await call("/api/secret", withCookie(bad))).status, bad).toBe(401);
    }
  });

  it("expires after 14 days, and is renewed while in use once less than half is left", async () => {
    const { login, call, clock } = await build();
    const cookie = cookieOf(await login(PASSWORD));

    clock.t += 3 * 86_400_000;
    const early = await call("/api/secret", withCookie(cookie));
    expect(early.status).toBe(200);
    expect(early.headers.get("set-cookie")).toBeNull(); // plenty left: not renewed

    clock.t += 5 * 86_400_000; // 8 days in: under half left
    const renewed = await call("/api/secret", withCookie(cookie));
    expect(renewed.status).toBe(200);
    expect(renewed.headers.get("set-cookie")).toContain(`Max-Age=${14 * 86400}`);
    const fresh = cookieOf(renewed);
    clock.t += 10 * 86_400_000; // 18 days after sign-in: the old cookie is dead, the renewed one is not
    expect((await call("/api/secret", withCookie(cookie))).status).toBe(401);
    expect((await call("/api/secret", withCookie(fresh))).status).toBe(200);
    clock.t += 15 * 86_400_000;
    expect((await call("/api/secret", withCookie(fresh))).status).toBe(401);
  });

  it("signing out clears the cookie", async () => {
    const { login, call } = await build();
    const cookie = cookieOf(await login(PASSWORD));
    const response = await call("/api/auth/logout", { method: "POST", ...withCookie(cookie) });
    expect(await response.json()).toEqual({ signedOut: true });
    expect(response.headers.get("set-cookie")).toContain("Max-Age=0");
  });

  it("logs wrong passwords and lockouts, never the password, and says when everyone is signed out", async () => {
    const lines: string[] = [];
    const dataDir = await tempDir();
    const auth = createAuth({ password: PASSWORD, dataDir, log: (l) => lines.push(l), now: () => Date.parse("2026-03-01T12:00:00Z") });
    const app = new Hono();
    app.use("*", auth.middleware);
    app.route("/", auth.routes);
    const post = (password: string, address = "10.0.0.5") =>
      Promise.resolve(app.request("/login", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ password }).toString() }, { incoming: { socket: { remoteAddress: address } } }));
    for (let i = 0; i < 5; i++) await post("hunter2-secret-guess");
    expect(lines).toHaveLength(5);
    expect(lines[0]).toContain("Wrong password on the sign-in page from 10.0.0.5 (1 of 5 allowed)");
    expect(lines[4]).toContain("locked out for 15 minutes");
    expect(lines.join("\n")).not.toContain("hunter2");
    const ok = await post(PASSWORD, "10.0.0.9");
    expect(ok.status).toBe(303);
    expect(lines).toHaveLength(5); // a right password is not logged as a failure
  });

  it("signing out everywhere ends every session on every device, including after a restart", async () => {
    const { login, call, dataDir, clock } = await build();
    const laptop = cookieOf(await login(PASSWORD));
    const phone = cookieOf(await login(PASSWORD, { address: "10.0.0.9" }));
    const post = (cookie: string, password: unknown) =>
      call("/api/auth/logout-everywhere", { method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify({ password }) });

    const response = await post(laptop, PASSWORD);
    expect(response.status).toBe(200);
    expect(response.headers.get("set-cookie")).toContain("Max-Age=0");
    expect((await call("/api/secret", withCookie(laptop))).status).toBe(401);
    expect((await call("/api/secret", withCookie(phone))).status).toBe(401);

    const restarted = await build({ dataDir, clock });
    expect((await restarted.call("/api/secret", withCookie(phone))).status).toBe(401);
    const again = cookieOf(await restarted.login(PASSWORD));
    expect((await restarted.call("/api/secret", withCookie(again))).status).toBe(200);
    expect(statSync(join(dataDir, "session.key")).mode & 0o077).toBe(0);
  });

  it("signing out everywhere needs a session and the password, and wrong passwords count toward the limits", async () => {
    const { login, call } = await build();
    const cookie = cookieOf(await login(PASSWORD));
    const post = (headers: Record<string, string>, password: unknown) =>
      call("/api/auth/logout-everywhere", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify({ password }) });

    expect((await post({}, PASSWORD)).status).toBe(401); // no session
    expect(await (await post({ cookie }, "not the password")).json()).toMatchObject({ error: "wrong_password" });
    expect((await post({ cookie }, 12345)).status).toBe(401);
    expect((await call("/api/secret", withCookie(cookie))).status).toBe(200); // still signed in

    for (let i = 0; i < 3; i++) await post({ cookie }, "nope");
    const blocked = await post({ cookie }, PASSWORD);
    expect(blocked.status).toBe(429);
    expect((await call("/api/secret", withCookie(cookie))).status).toBe(200); // the right password was not even tried
  });

  it("survives a restart (the key is in the data folder), but not a change of password", async () => {
    const first = await build();
    const cookie = cookieOf(await first.login(PASSWORD));
    expect(statSync(join(first.dataDir, "session.key")).mode & 0o077).toBe(0); // readable by the owner only

    const restarted = await build({ dataDir: first.dataDir, clock: first.clock });
    expect((await restarted.call("/api/secret", withCookie(cookie))).status).toBe(200);

    const changed = await build({ dataDir: first.dataDir, clock: first.clock, password: "a completely new password" });
    expect((await changed.call("/api/secret", withCookie(cookie))).status).toBe(401);
    expect((await changed.login(PASSWORD)).status).toBe(401);
    expect((await changed.login("a completely new password")).status).toBe(303);
  });

  it("is not valid in a different data folder", async () => {
    const one = await build();
    const other = await build();
    const cookie = cookieOf(await one.login(PASSWORD));
    expect((await other.call("/api/secret", withCookie(cookie))).status).toBe(401);
  });
});

describe("guessing the password", () => {
  it("locks a client out after 5 wrong passwords, even for the right one, until the window passes", async () => {
    const { login, call, clock } = await build();
    for (let i = 0; i < 5; i++) expect((await login("wrong")).status).toBe(401);

    const blocked = await login(PASSWORD);
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(await blocked.text()).toContain("Too many wrong passwords");
    expect(blocked.headers.get("set-cookie")).toBeNull();

    expect((await login(PASSWORD, { address: "10.0.0.99" })).status).toBe(303); // another client is unaffected
    expect((await call("/api/secret")).status).toBe(401);

    clock.t += 16 * 60_000;
    expect((await login(PASSWORD)).status).toBe(303);
  });

  it("clears the count on a successful sign-in", async () => {
    const { login } = await build();
    for (let i = 0; i < 4; i++) await login("wrong");
    expect((await login(PASSWORD)).status).toBe(303);
    for (let i = 0; i < 4; i++) expect((await login("wrong")).status).toBe(401); // a fresh allowance
  });

  it("limits attempts overall, so spreading them over many addresses does not help", async () => {
    const { login } = await build();
    for (let i = 0; i < 50; i++) await login("wrong", { address: `10.1.${Math.floor(i / 4)}.${i % 4}` });
    expect((await login(PASSWORD, { address: "10.9.9.9" })).status).toBe(429);
  });

  it("tells clients apart by the forwarded address only when a proxy is trusted", async () => {
    const trusting = await build({ trustProxy: true });
    for (let i = 0; i < 5; i++) await trusting.login("wrong", { headers: { "x-forwarded-for": "203.0.113.7" } });
    expect((await trusting.login(PASSWORD, { headers: { "x-forwarded-for": "203.0.113.7" } })).status).toBe(429);
    expect((await trusting.login(PASSWORD, { headers: { "x-forwarded-for": "203.0.113.8" } })).status).toBe(303);

    const ignoring = await build({ trustProxy: false });
    for (let i = 0; i < 5; i++) await ignoring.login("wrong", { headers: { "x-forwarded-for": `203.0.113.${i}` } });
    // A client cannot dodge the limit by inventing a forwarded address when nothing is trusting it.
    expect((await ignoring.login(PASSWORD, { headers: { "x-forwarded-for": "198.51.100.1" } })).status).toBe(429);
  });
});

describe("the password setting", () => {
  it("is off when nothing is given, and needs at least 12 characters when it is on", async () => {
    expect(readLoginPassword({})).toBeNull();
    expect(readLoginPassword({ LOGBOOK_PASSWORD: "" })).toBeNull();
    expect(readLoginPassword({ LOGBOOK_PASSWORD: "twelve chars" })).toBe("twelve chars");
    expect(() => readLoginPassword({ LOGBOOK_PASSWORD: "short" })).toThrow(/at least 12 characters/);
  });

  it("can come from a file, as Docker secrets provide, with the trailing newline removed", async () => {
    const dir = await tempDir();
    const file = join(dir, "password");
    await writeFile(file, "from a secret file\n");
    expect(readLoginPassword({ LOGBOOK_PASSWORD_FILE: file })).toBe("from a secret file");
    expect(readLoginPassword({ LOGBOOK_PASSWORD_FILE: file, LOGBOOK_PASSWORD: "ignored in favour of the file" })).toBe("from a secret file");
    await writeFile(file, "short\n");
    expect(() => readLoginPassword({ LOGBOOK_PASSWORD_FILE: file })).toThrow(/at least 12/);
    expect(() => readLoginPassword({ LOGBOOK_PASSWORD_FILE: join(dir, "missing") })).toThrow();
  });
});
