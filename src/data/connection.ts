import BetterSqlite3 from "better-sqlite3";
import { Kysely, SqliteDialect } from "kysely";
import type { Database } from "./schema.js";

export interface ConnectionOptions {
  /** File path, or ":memory:" for an ephemeral database (tests). */
  filename: string;
  /** How long a writer waits for a lock before failing, in milliseconds. */
  busyTimeoutMs?: number;
}

export interface Connection {
  db: Kysely<Database>;
  close(): Promise<void>;
}

/**
 * SQLite-specific setup lives here and nowhere else (design decision 2):
 * WAL so readers do not block the single writer, a busy timeout for the few
 * concurrent writers (web, MCP, background jobs) and foreign keys enforced on
 * every connection, because SQLite does not enforce them by default.
 */
export function openConnection(options: ConnectionOptions): Connection {
  const sqlite = new BetterSqlite3(options.filename);
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma(`busy_timeout = ${options.busyTimeoutMs ?? 5000}`);
  sqlite.pragma("foreign_keys = ON");

  const db = new Kysely<Database>({ dialect: new SqliteDialect({ database: sqlite }) });
  return {
    db,
    close: () => db.destroy(),
  };
}
