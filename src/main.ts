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

import { accessSync, constants, existsSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import { createApp } from "./app.js";
import { createMcpHandler } from "./adapters/mcp/index.js";
import { authOffRoutes, createAuth, readLoginPassword } from "./adapters/web/auth.js";
import { createHttpsGuard } from "./adapters/web/https-guard.js";
import { createWebApp } from "./adapters/web/index.js";
import { applyPendingRestore, readBackupStatus, runScheduledBackup } from "./data/index.js";
import { createRequestGuard, parseAllowedHosts } from "./local-guard.js";

/** Creates the folder if needed and stops with a plain explanation when this program cannot write to it, instead of a stack trace. */
function requireWritableFolder(dir: string, setting: string): void {
  try {
    mkdirSync(dir, { recursive: true });
    accessSync(dir, constants.W_OK);
  } catch (error) {
    const user = typeof process.getuid === "function" ? ` (it runs as user id ${process.getuid()})` : "";
    const reason = error instanceof Error ? error.message : String(error);
    console.error(
      `${setting} is ${dir}, and this program cannot write there${user}: ${reason}\n` +
        `Make that folder writable by that user. In Docker, a folder mounted at /data or /backups must be owned by user id 1000 ` +
        `(sudo chown -R 1000:1000 <folder>); the default named volumes need nothing.`,
    );
    process.exit(1);
  }
}

/**
 * Starts the application: the database and attachments under DATA_DIR, the HTTP endpoints, and the
 * built web UI. It answers only requests addressed to this computer, because there is no sign-in yet.
 */
async function main(): Promise<void> {
  const dataDir = resolve(process.env["DATA_DIR"] ?? "data");
  const backupsDir = resolve(process.env["BACKUP_DIR"] ?? join(dataDir, "backups"));
  requireWritableFolder(dataDir, "DATA_DIR");
  requireWritableFolder(backupsDir, "BACKUP_DIR");
  const port = Number(process.env["PORT"] ?? 3000);
  const host = process.env["HOST"] ?? "127.0.0.1";
  const webDir = resolve(process.env["WEB_DIR"] ?? "web/dist");

  // Optional sign-in, turned on by giving a password (LOGBOOK_PASSWORD, or LOGBOOK_PASSWORD_FILE for a Docker secret).
  let password: string | null;
  try {
    password = readLoginPassword(process.env);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
  const trustProxy = process.env["TRUST_PROXY"] === "true";
  const auth = password ? createAuth({ password, dataDir, trustProxy }) : null;

  // Extra host names the app answers to (for a container or another device). That exposes your records to anyone who can
  // reach the port, so it needs the sign-in, unless the owner says they understand the risk.
  const allowedHosts = parseAllowedHosts(process.env["ALLOWED_HOSTS"]);
  if (allowedHosts.length > 0 && !auth && process.env["ALLOW_INSECURE_NETWORK"] !== "true") {
    console.error(
      `ALLOWED_HOSTS (${allowedHosts.join(", ")}) would let other devices reach the logbook without a sign-in: anyone on the network could read, change or export your records.\n` +
        "Set LOGBOOK_PASSWORD (at least 12 characters) to require sign-in, remove ALLOWED_HOSTS, or set ALLOW_INSECURE_NETWORK=true only on a network you fully trust.",
    );
    process.exit(1);
  }
  const isAllowedRequest = createRequestGuard(allowedHosts);

  // A restore asked for on the Agent/Data screen is carried out now, before the database is opened.
  const restore = await applyPendingRestore(dataDir, () => new Date().toISOString());
  if (restore.applied) console.log("A restore from a backup was applied. The previous state was saved under the safety folder.");
  if (restore.error) console.error(`A requested restore could not be carried out and the data was left as it was: ${restore.error}`);

  const app = await createApp({ filename: resolve(dataDir, "vehicle.db"), backupsDir });

  const server = new Hono();
  // The app has no sign-in, so it must only answer requests that really come from this computer's own address.
  // This stops a web page in your browser from reaching it through a hostile hostname (DNS rebinding).
  server.use("*", async (c, next) => {
    if (!isAllowedRequest(c.req.header("host"), c.req.header("origin"))) return c.json({ error: "forbidden", message: "This app only answers requests addressed to this computer." }, 403);
    await next();
  });
  // Under any name other than this computer's own, plain HTTP is refused (the password and session would cross the network
  // readable). ALLOW_PLAIN_HTTP=true is the owner's explicit acceptance of that, for a network they fully trust.
  server.use("*", createHttpsGuard({ trustProxy, allowPlainHttp: process.env["ALLOW_PLAIN_HTTP"] === "true" }));
  // Headers every response gets: no guessing types, no framing by other sites, no referrer leaks.
  server.use("*", async (c, next) => {
    await next();
    c.header("x-content-type-options", "nosniff");
    c.header("x-frame-options", "SAMEORIGIN");
    c.header("referrer-policy", "same-origin");
  });
  // Sign-in (when on) guards the screens and the data endpoints; the agent endpoint has its own token and the health check stays open.
  if (auth) server.use("*", auth.middleware);
  server.route("/", auth ? auth.routes : authOffRoutes());
  server.all("/mcp", (c) => createMcpHandler(app)(c.req.raw));
  server.route("/", createWebApp(app));

  if (existsSync(webDir)) {
    server.use("/*", serveStatic({ root: webDir.startsWith(process.cwd()) ? webDir.slice(process.cwd().length + 1) : webDir }));
    // Any other path is a screen of the single-page app.
    server.get("*", serveStatic({ path: `${webDir.startsWith(process.cwd()) ? webDir.slice(process.cwd().length + 1) : webDir}/index.html` }));
  } else {
    server.get("/", (c) =>
      c.text("The web UI has not been built yet. Run `npm run build:web`, or `npm run dev:web` while developing.", 503),
    );
  }

  const listener = serve({ fetch: server.fetch, port, hostname: host }, (info) => {
    console.log(`Vehicle logbook running at http://${info.address}:${info.port}`);
    console.log(`Data is kept in ${dataDir}`);
    console.log(auth ? "Sign-in is on: a password is required for the screens (the agent endpoint uses its own token)." : "Sign-in is off: the app answers only to this computer.");
    if (auth && allowedHosts.length > 0) console.log(`Reachable as ${allowedHosts.join(", ")}. Passwords cross the network unencrypted unless you serve it over HTTPS (see docs/docker.md).`);
  });

  // Automatic backups: every BACKUP_EVERY_HOURS (default 24; 0 turns them off), keeping the newest BACKUP_KEEP (default 7).
  // Each is verified by restoring it to a temporary place; a failure is recorded where the Data screen shows it.
  const everyHours = Number(process.env["BACKUP_EVERY_HOURS"] ?? 24);
  const keep = Math.max(1, Number(process.env["BACKUP_KEEP"] ?? 7));
  let backupTimer: NodeJS.Timeout | undefined;
  if (everyHours > 0) {
    const source = { databaseFile: resolve(dataDir, "vehicle.db"), attachmentsDir: join(dataDir, "attachments") };
    const due = async () => {
      const last = (await readBackupStatus(backupsDir)).lastRunAt;
      if (last && Date.now() - new Date(last).getTime() < everyHours * 3_600_000) return;
      const status = await runScheduledBackup(source, backupsDir, keep, () => new Date().toISOString());
      console.log(status.lastOk ? `Backup made: ${status.lastBackup}` : `Backup FAILED: ${status.lastError}`);
    };
    // Check shortly after start and then every ten minutes, so a computer that was asleep catches up.
    setTimeout(() => void due().catch(console.error), 5_000).unref();
    backupTimer = setInterval(() => void due().catch(console.error), 600_000);
    backupTimer.unref();
    console.log(`Automatic backups: every ${everyHours} hour(s), keeping ${keep}, in ${backupsDir}`);
  }

  const shutdown = async () => {
    if (backupTimer) clearInterval(backupTimer);
    listener.close();
    await app.close();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
