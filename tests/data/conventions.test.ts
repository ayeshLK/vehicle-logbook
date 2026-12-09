import { sql } from "kysely";
import { afterEach, describe, expect, it } from "vitest";
import { createStrictTable, newId, nowUtc, openConnection, toUtcIso, type Connection } from "../../src/data/index.js";

const open: Connection[] = [];
afterEach(async () => {
  while (open.length) await open.pop()!.close();
});

function memory(): Connection {
  const c = openConnection({ filename: ":memory:" });
  open.push(c);
  return c;
}

describe("strict typing", () => {
  it("rejects a text value in a numeric column", async () => {
    const { db } = memory();
    await createStrictTable(db, "readings", "id TEXT PRIMARY KEY NOT NULL, energy_wh INTEGER NOT NULL");

    await expect(sql`INSERT INTO readings (id, energy_wh) VALUES ('r1', 'thirty-eight')`.execute(db)).rejects.toThrow(
      /datatype|INTEGER/i,
    );
    await expect(sql`INSERT INTO readings (id, energy_wh) VALUES ('r2', 38500)`.execute(db)).resolves.toBeDefined();
  });

  it("enforces CHECK constraints declared in the schema", async () => {
    const { db } = memory();
    await createStrictTable(db, "soc", "id TEXT PRIMARY KEY NOT NULL, percent INTEGER CHECK (percent BETWEEN 0 AND 100)");
    await expect(sql`INSERT INTO soc (id, percent) VALUES ('s1', 110)`.execute(db)).rejects.toThrow(/CHECK/i);
  });

  it("does not turn a missing value into zero", async () => {
    const { db } = memory();
    await createStrictTable(db, "costs", "id TEXT PRIMARY KEY NOT NULL, cost_minor INTEGER");
    await sql`INSERT INTO costs (id) VALUES ('c1')`.execute(db);
    const row = await sql<{ cost_minor: number | null }>`SELECT cost_minor FROM costs WHERE id = 'c1'`.execute(db);
    expect(row.rows[0]?.cost_minor).toBeNull();
  });
});

describe("conventions helpers", () => {
  it("generates distinct UUID identifiers", () => {
    const a = newId();
    const b = newId();
    expect(a).not.toBe(b);
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  });

  it("produces UTC ISO timestamps ending in Z", () => {
    expect(nowUtc()).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    expect(toUtcIso(new Date("2026-03-12T09:30:00+05:30"))).toBe("2026-03-12T04:00:00.000Z");
  });

  it("rejects an invalid date", () => {
    expect(() => toUtcIso(new Date("not a date"))).toThrow(RangeError);
  });
});
