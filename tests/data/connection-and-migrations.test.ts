import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sql } from "kysely";
import { afterEach, describe, expect, it } from "vitest";
import {
  LATEST_SCHEMA_VERSION,
  appliedMigrations,
  migrateToLatest,
  openConnection,
  type Connection,
} from "../../src/data/index.js";

const open: Connection[] = [];
const dirs: string[] = [];

function memory(): Connection {
  const c = openConnection({ filename: ":memory:" });
  open.push(c);
  return c;
}

afterEach(async () => {
  while (open.length) await open.pop()!.close();
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

describe("migrations", () => {
  it("brings a fresh database to the latest schema", async () => {
    const { db } = memory();
    const report = await migrateToLatest(db);

    expect(report.applied).toContain(LATEST_SCHEMA_VERSION);
    expect(await appliedMigrations(db)).toContain(LATEST_SCHEMA_VERSION);

    const tables = await sql<{ name: string }>`SELECT name FROM sqlite_master WHERE type = 'table'`.execute(db);
    expect(tables.rows.map((r) => r.name)).toContain("app_meta");
  });

  it("is safe to run again and applies nothing the second time", async () => {
    const { db } = memory();
    await migrateToLatest(db);
    const second = await migrateToLatest(db);
    expect(second.applied).toEqual([]);
  });

  it("creates STRICT tables", async () => {
    const { db } = memory();
    await migrateToLatest(db);
    const row = await sql<{ strict: number }>`SELECT strict FROM pragma_table_list WHERE name = 'app_meta'`.execute(db);
    expect(row.rows[0]?.strict).toBe(1);
  });
});

describe("connection settings", () => {
  it("enforces foreign keys on the connection", async () => {
    const { db } = memory();
    const flag = await sql<{ foreign_keys: number }>`PRAGMA foreign_keys`.execute(db);
    expect(flag.rows[0]?.foreign_keys).toBe(1);

    await sql`CREATE TABLE parent (id TEXT PRIMARY KEY NOT NULL) STRICT`.execute(db);
    await sql`CREATE TABLE child (id TEXT PRIMARY KEY NOT NULL, parent_id TEXT NOT NULL REFERENCES parent(id)) STRICT`.execute(db);

    await expect(sql`INSERT INTO child (id, parent_id) VALUES ('c1', 'missing')`.execute(db)).rejects.toThrow(
      /FOREIGN KEY/i,
    );

    await sql`INSERT INTO parent (id) VALUES ('p1')`.execute(db);
    await expect(sql`INSERT INTO child (id, parent_id) VALUES ('c1', 'p1')`.execute(db)).resolves.toBeDefined();
  });

  it("uses WAL and a busy timeout on a file database", async () => {
    const dir = mkdtempSync(join(tmpdir(), "vlm-"));
    dirs.push(dir);
    const c = openConnection({ filename: join(dir, "test.db"), busyTimeoutMs: 1234 });
    open.push(c);

    const mode = await sql<{ journal_mode: string }>`PRAGMA journal_mode`.execute(c.db);
    expect(mode.rows[0]?.journal_mode).toBe("wal");
    const timeout = await sql<{ timeout: number }>`PRAGMA busy_timeout`.execute(c.db);
    expect(timeout.rows[0]?.timeout).toBe(1234);
  });
});
