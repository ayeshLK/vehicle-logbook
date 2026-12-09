import { afterEach, describe, expect, it } from "vitest";
import { createSettingsService, defaultSettings } from "../../src/core/index.js";
import { createSettingsRepository, migrateToLatest, openConnection, type Connection } from "../../src/data/index.js";

const open: Connection[] = [];
afterEach(async () => {
  while (open.length) await open.pop()!.close();
});

async function migratedMemory() {
  const c = openConnection({ filename: ":memory:" });
  open.push(c);
  await migrateToLatest(c.db);
  return c;
}

describe("settings persisted in the database", () => {
  it("loads defaults from an empty table", async () => {
    const { db } = await migratedMemory();
    const service = createSettingsService(createSettingsRepository(db));
    expect(await service.getAll()).toEqual(defaultSettings());
  });

  it("a changed value takes effect and survives a new service instance", async () => {
    const { db } = await migratedMemory();
    await createSettingsService(createSettingsRepository(db)).set("dueSoonDistance", 1500);

    const fresh = createSettingsService(createSettingsRepository(db));
    expect(await fresh.get("dueSoonDistance")).toBe(1500);
  });

  it("updates an existing value instead of adding a second row", async () => {
    const { db } = await migratedMemory();
    const service = createSettingsService(createSettingsRepository(db));
    await service.set("dueSoonDays", 20);
    await service.set("dueSoonDays", 25);

    const rows = await db.selectFrom("settings").selectAll().where("key", "=", "dueSoonDays").execute();
    expect(rows).toHaveLength(1);
    expect(await service.get("dueSoonDays")).toBe(25);
  });

  it("an invalid value is rejected and nothing is written", async () => {
    const { db } = await migratedMemory();
    const service = createSettingsService(createSettingsRepository(db));
    await expect(service.set("projectionMinPoints", 0)).rejects.toThrow(/Invalid setting/);
    expect(await db.selectFrom("settings").selectAll().execute()).toEqual([]);
  });

  it("reset removes the stored value", async () => {
    const { db } = await migratedMemory();
    const service = createSettingsService(createSettingsRepository(db));
    await service.set("staleOdometerDays", 7);
    await service.reset("staleOdometerDays");
    expect(await db.selectFrom("settings").selectAll().execute()).toEqual([]);
    expect(await service.get("staleOdometerDays")).toBe(14);
  });
});
