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

// Optional sign-in for the web screens: one owner password, set from the environment.
//
// - The password is never stored. It is checked with scrypt (slow on purpose), compared in constant time.
// - A session is a signed cookie, so nothing about it is kept on the server and a restart does not sign you out. The signing
//   key is created once in the data folder and is mixed with the password, so changing the password signs everyone out.
// - Failed attempts are limited per client and overall.
// - The agent endpoint (/mcp) has its own token and is not behind this sign-in; the health check stays open.
import { createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Hono, type Context, type MiddlewareHandler } from "hono";

export const COOKIE_NAME = "lb_session";
const SESSION_DAYS = 14;
const MIN_PASSWORD_LENGTH = 12;
const MAX_ATTEMPT_LENGTH = 256;

/** Failed sign-ins allowed from one client, and from everyone together, in each window. */
const FAILURES_PER_CLIENT = 5;
const FAILURES_OVERALL = 50;
const WINDOW_MS = 15 * 60_000;

/**
 * The sign-in password from the environment: LOGBOOK_PASSWORD, or LOGBOOK_PASSWORD_FILE (a file holding it, as Docker secrets
 * provide). Returns null when sign-in is not turned on. Throws if it is turned on with a password that is too short.
 */
export function readLoginPassword(env: Record<string, string | undefined>): string | null {
  const file = env["LOGBOOK_PASSWORD_FILE"]?.trim();
  const raw = file ? readFileSync(file, "utf8").replace(/\r?\n$/, "") : env["LOGBOOK_PASSWORD"];
  if (raw === undefined || raw === "") return null;
  if (raw.length < MIN_PASSWORD_LENGTH) {
    throw new Error(`The sign-in password must be at least ${MIN_PASSWORD_LENGTH} characters (a few ordinary words is fine). Nothing was started.`);
  }
  return raw;
}

export interface AuthOptions {
  password: string;
  /** Where the session signing key is kept, so a restart does not sign anyone out. */
  dataDir: string;
  /** Trust X-Forwarded-For and X-Forwarded-Proto from a reverse proxy in front of the app. */
  trustProxy?: boolean;
  now?: () => number;
  /** Where sign-in events (wrong passwords, lockouts, sign out everywhere) are written; the container log by default. */
  log?: (line: string) => void;
}

export interface Auth {
  middleware: MiddlewareHandler;
  routes: Hono;
}

const b64 = (buffer: Buffer) => buffer.toString("base64url");

/** Only a path on this site: never another host, so a sign-in link cannot be used to send someone elsewhere. */
export function safeNext(value: unknown): string {
  if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//") || value.includes("\\") || /[\r\n]/.test(value)) return "/";
  return value;
}

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);

function loginPage(next: string, message: string | null): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>Sign in · Vehicle logbook</title>
<style>
  :root { --bg: #f4f7f6; --card: #fff; --text: #14201e; --muted: #5a6b68; --line: #cfd9d6; --accent: #0f8f7e; --on: #fff; --danger: #b3261e; }
  @media (prefers-color-scheme: dark) { :root { --bg: #0a1211; --card: #101c1a; --text: #e8f0ee; --muted: #93a6a2; --line: #26403b; --accent: #36d1bb; --on: #06201b; --danger: #ff8a80; } }
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: var(--bg); color: var(--text); font: 16px/1.5 system-ui, sans-serif; }
  main { width: min(92vw, 380px); background: var(--card); border: 1px solid var(--line); border-radius: 16px; padding: 1.6rem; }
  h1 { margin: 0 0 .3rem; font-size: 1.25rem; }
  p { margin: 0 0 1.1rem; color: var(--muted); font-size: .92rem; }
  label { display: block; font-weight: 600; font-size: .9rem; margin-bottom: .35rem; }
  input { width: 100%; min-height: 46px; padding: .55rem .8rem; border: 1px solid var(--line); border-radius: 10px; background: transparent; color: inherit; font: inherit; }
  input:focus-visible, button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  button { width: 100%; min-height: 46px; margin-top: 1rem; border: 0; border-radius: 10px; background: var(--accent); color: var(--on); font: inherit; font-weight: 650; cursor: pointer; }
  .error { margin: 0 0 1rem; color: var(--danger); font-weight: 550; }
</style>
</head>
<body>
<main>
  <h1>Vehicle logbook</h1>
  <p>Enter the password to continue.</p>
  ${message ? `<p class="error" role="alert">${escapeHtml(message)}</p>` : ""}
  <form method="post" action="/login">
    <input type="hidden" name="next" value="${escapeHtml(next)}">
    <label for="password">Password</label>
    <input id="password" name="password" type="password" autocomplete="current-password" required autofocus maxlength="${MAX_ATTEMPT_LENGTH}">
    <button type="submit">Sign in</button>
  </form>
</main>
</body>
</html>
`;
}

export function createAuth(options: AuthOptions): Auth {
  const now = options.now ?? Date.now;
  const log = options.log ?? ((line: string) => console.warn(`[sign-in] ${line}`));

  // The password is turned into a verifier once; each attempt is hashed the same slow way and compared in constant time.
  const salt = randomBytes(16);
  const verifier = scryptSync(options.password, salt, 32);
  const passwordMatches = (attempt: string) => {
    if (attempt.length === 0 || attempt.length > MAX_ATTEMPT_LENGTH) return false;
    return timingSafeEqual(scryptSync(attempt, salt, 32), verifier);
  };

  // The signing key lives in the data folder (so restarts keep sessions) and is bound to the password (so changing it ends them).
  mkdirSync(options.dataDir, { recursive: true });
  const keyFile = join(options.dataDir, "session.key");
  if (!existsSync(keyFile)) {
    writeFileSync(keyFile, randomBytes(32).toString("hex"), { mode: 0o600, flag: "wx" });
  }
  try {
    chmodSync(keyFile, 0o600);
  } catch {
    // Not every filesystem supports it; the key is still only readable through the data folder.
  }
  const deriveKey = (fileKey: Buffer) => createHmac("sha256", fileKey).update("session-v1\0").update(options.password).digest();
  let signingKey = deriveKey(Buffer.from(readFileSync(keyFile, "utf8").trim(), "hex"));
  /** Replaces the key on disk and in memory: every cookie issued so far stops verifying, on every device. */
  const rotateKey = () => {
    const fresh = randomBytes(32);
    const tmp = `${keyFile}.new`;
    writeFileSync(tmp, fresh.toString("hex"), { mode: 0o600 });
    renameSync(tmp, keyFile);
    signingKey = deriveKey(fresh);
  };

  const sign = (payload: string) => b64(createHmac("sha256", signingKey).update(payload).digest());
  const issue = () => {
    const expires = Math.floor(now() / 1000) + SESSION_DAYS * 86_400;
    const payload = `v1.${expires}`;
    return { value: `${payload}.${sign(payload)}`, expires };
  };
  /** The seconds left on a valid session cookie, or null when it is missing, forged or expired. */
  const secondsLeft = (cookie: string | undefined): number | null => {
    if (!cookie) return null;
    const parts = cookie.split(".");
    if (parts.length !== 3 || parts[0] !== "v1") return null;
    const given = Buffer.from(parts[2]!);
    const expected = Buffer.from(sign(`v1.${parts[1]}`));
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
    const left = Number(parts[1]) - Math.floor(now() / 1000);
    return Number.isFinite(left) && left > 0 ? left : null;
  };

  const readCookie = (c: Context): string | undefined => {
    for (const part of (c.req.header("cookie") ?? "").split(";")) {
      const [name, ...value] = part.trim().split("=");
      if (name === COOKIE_NAME) return value.join("=");
    }
    return undefined;
  };
  const secure = (c: Context) =>
    new URL(c.req.url).protocol === "https:" || (options.trustProxy === true && c.req.header("x-forwarded-proto")?.split(",")[0]?.trim() === "https");
  const setCookie = (c: Context, value: string, maxAge: number) =>
    c.header("set-cookie", `${COOKIE_NAME}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure(c) ? "; Secure" : ""}`, { append: true });

  // Failed attempts, per client and overall. Kept in memory: a restart clears them, which is acceptable for a home app.
  const failures = new Map<string, { count: number; resetAt: number }>();
  const clientKey = (c: Context): string => {
    const forwarded = options.trustProxy ? c.req.header("x-forwarded-for")?.split(",")[0]?.trim() : undefined;
    const socket = (c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined)?.incoming?.socket?.remoteAddress;
    return forwarded || socket || "unknown";
  };
  const bucket = (key: string) => {
    const t = now();
    for (const [k, v] of failures) if (v.resetAt <= t) failures.delete(k);
    let entry = failures.get(key);
    if (!entry) {
      entry = { count: 0, resetAt: t + WINDOW_MS };
      failures.set(key, entry);
    }
    return entry;
  };
  /** Records a wrong password (never the password itself) and says so when it tips the client or the whole app into a lockout. */
  const recordFailure = (key: string, where: string) => {
    const client = bucket(key);
    const overall = bucket("*");
    client.count++;
    overall.count++;
    const who = key.slice(0, 64).replace(/[^\w.:%-]/g, "?");
    const lock = client.count === FAILURES_PER_CLIENT ? `; ${who} is locked out for ${Math.ceil(WINDOW_MS / 60_000)} minutes` : overall.count === FAILURES_OVERALL ? `; all sign-ins are paused for ${Math.ceil(WINDOW_MS / 60_000)} minutes` : "";
    log(`Wrong password ${where} from ${who} (${client.count} of ${FAILURES_PER_CLIENT} allowed)${lock}`);
  };
  const blockedFor = (key: string): number => {
    const client = bucket(key);
    const overall = bucket("*");
    if (client.count >= FAILURES_PER_CLIENT) return Math.ceil((client.resetAt - now()) / 1000);
    if (overall.count >= FAILURES_OVERALL) return Math.ceil((overall.resetAt - now()) / 1000);
    return 0;
  };

  const OPEN = (path: string) =>
    path === "/login" || path === "/api/health" || path === "/mcp" || path.startsWith("/api/auth/");

  const middleware: MiddlewareHandler = async (c, next) => {
    const path = new URL(c.req.url).pathname;
    if (OPEN(path)) return next();
    const left = secondsLeft(readCookie(c));
    if (left === null) {
      if (path.startsWith("/api")) return c.json({ error: "unauthenticated", message: "Sign in to continue." }, 401);
      if (c.req.method === "GET" || c.req.method === "HEAD") {
        const next = path + new URL(c.req.url).search;
        return c.redirect(`/login?next=${encodeURIComponent(next)}`, 302);
      }
      return c.json({ error: "unauthenticated", message: "Sign in to continue." }, 401);
    }
    await next();
    // Keep an active session going: renew it once less than half of it is left.
    if (left < (SESSION_DAYS * 86_400) / 2) {
      const fresh = issue();
      setCookie(c, fresh.value, SESSION_DAYS * 86_400);
    }
  };

  const routes = new Hono();

  routes.get("/login", (c) => {
    const next = safeNext(c.req.query("next"));
    if (secondsLeft(readCookie(c)) !== null) return c.redirect(next, 302);
    return c.html(loginPage(next, null), 200, { "cache-control": "no-store", "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'" });
  });

  routes.post("/login", async (c) => {
    const body = await c.req.parseBody().catch(() => ({}) as Record<string, unknown>);
    const next = safeNext(body["next"]);
    const headers = { "cache-control": "no-store", "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'" };
    const key = clientKey(c);

    const wait = blockedFor(key);
    if (wait > 0) {
      c.header("retry-after", String(wait));
      return c.html(loginPage(next, `Too many wrong passwords. Try again in ${Math.ceil(wait / 60)} minute${wait > 90 ? "s" : ""}.`), 429, headers);
    }
    const attempt = typeof body["password"] === "string" ? body["password"] : "";
    if (!passwordMatches(attempt)) {
      recordFailure(key, "on the sign-in page");
      return c.html(loginPage(next, "That password is not right."), 401, headers);
    }
    failures.delete(key);
    const session = issue();
    setCookie(c, session.value, SESSION_DAYS * 86_400);
    return c.redirect(next, 303);
  });

  routes.post("/api/auth/logout", (c) => {
    setCookie(c, "", 0);
    return c.json({ signedOut: true });
  });

  // Ends every session on every device, this one included. Needs a valid session and the password again, so someone at an
  // unlocked screen cannot use it; wrong passwords count against the same limits as the sign-in page.
  routes.post("/api/auth/logout-everywhere", async (c) => {
    if (secondsLeft(readCookie(c)) === null) return c.json({ error: "unauthenticated", message: "Sign in to continue." }, 401);
    const key = clientKey(c);
    const wait = blockedFor(key);
    if (wait > 0) {
      c.header("retry-after", String(wait));
      return c.json({ error: "too_many_attempts", message: `Too many wrong passwords. Try again in ${Math.ceil(wait / 60)} minute${wait > 90 ? "s" : ""}.` }, 429);
    }
    const body = (await c.req.json().catch(() => ({}))) as { password?: unknown };
    if (typeof body.password !== "string" || !passwordMatches(body.password)) {
      recordFailure(key, "when signing out everywhere");
      return c.json({ error: "wrong_password", message: "That password is not right." }, 401);
    }
    failures.delete(key);
    rotateKey();
    log(`Signed out everywhere (requested from ${clientKey(c).slice(0, 64).replace(/[^\w.:%-]/g, "?")})`);
    setCookie(c, "", 0);
    return c.json({ signedOutEverywhere: true });
  });

  routes.get("/api/auth/status", (c) => c.json({ enabled: true, authenticated: secondsLeft(readCookie(c)) !== null }));

  return { middleware, routes };
}

/** The status route when sign-in is off, so the screens can tell without guessing. */
export function authOffRoutes(): Hono {
  const routes = new Hono();
  routes.get("/api/auth/status", (c) => c.json({ enabled: false, authenticated: true }));
  return routes;
}
