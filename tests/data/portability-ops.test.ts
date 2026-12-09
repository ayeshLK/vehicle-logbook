import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { applyPendingRestore, restoreBackup, runScheduledBackup } from "../../src/data/index.js";
import { createBackup, listBackups, pendingRestore, pruneBackups, requestRestore, verifyBackup } from "../../src/data/portability/backup.js";
import { closeTestApps } from "../helpers.js";
import { PDF, cleanup, diskApp, emptyApp, populate, readTable, tempDir, unpack } from "./portability-helpers.js";

afterEach(async () => {
  await closeTestApps();
  await cleanup();
});

/** A second connection to the same database file, to damage it the way real faults would. */
function plant(dir: string, statements: string[]) {
  const sqlite = new Database(join(dir, "vehicle.db"));
  sqlite.pragma("foreign_keys = OFF");
  for (const statement of statements) sqlite.exec(statement);
  sqlite.close();
}

describe("integrity check", () => {
  it("is clean for healthy data and notes (without alarm) a document kept after its record was deleted", async () => {
    const dir = await tempDir();
    const app = await diskApp(dir);
    const ids = await populate(app);
    expect(await app.portability.integrity()).toMatchObject({ ok: true, problems: [], checked: { attachmentFiles: 1 } });

    await app.serviceRecords.delete(ids.recordId, { attachments: "keep" });
    const report = await app.portability.integrity();
    expect(report.ok).toBe(true);
    expect(report.problems).toEqual([expect.objectContaining({ kind: "unlinked_attachment", severity: "info" })]);
  });

  it("reports a missing file, an altered file, a stray file and a planted orphan, and changes nothing", async () => {
    const dir = await tempDir();
    const app = await diskApp(dir);
    const ids = await populate(app);
    const second = await app.serviceRecords.attachments.add(ids.recordId, { fileName: "second.pdf", mediaType: "application/pdf", bytes: new TextEncoder().encode("%PDF-1.4\nsecond\n%%EOF") });
    const attachments = join(dir, "attachments");
    const rows = new Database(join(dir, "vehicle.db"), { readonly: true }).prepare("select id, storage_name from attachments").all() as Array<{ id: string; storage_name: string }>;
    const first = rows.find((r) => r.id === ids.attachmentId)!;

    await rm(join(attachments, first.storage_name)); // missing
    await writeFile(join(attachments, second.storageName), new TextEncoder().encode("%PDF-1.4\nXXXXXX\n%%EOF")); // altered
    await writeFile(join(attachments, "stray-file"), "nobody owns me"); // unowned
    plant(dir, [`update measurements set service_record_id = 'ghost' where service_record_id is not null`]); // orphan
    plant(dir, [`delete from odometer_readings where origin = 'service'`]); // visit with no reading

    const before = await readdir(attachments);
    const report = await app.portability.integrity();
    const kinds = report.problems.map((p) => p.kind);
    expect(report.ok).toBe(false);
    expect(kinds).toEqual(expect.arrayContaining(["attachment_missing_file", "attachment_altered", "attachment_unowned_file", "foreign_key", "owner_without_reading"]));
    expect(report.problems.find((p) => p.kind === "attachment_missing_file")!.message).toMatch(/report\.pdf/);
    expect(report.problems.find((p) => p.kind === "attachment_altered")!.message).toMatch(/second\.pdf/);
    expect(await readdir(attachments)).toEqual(before); // reporting only
    expect((await app.portability.integrity()).problems.length).toBe(report.problems.length);
  });
});

describe("permanent vehicle deletion", () => {
  it("removes the vehicle, its records and its files, and nothing belonging to another vehicle", async () => {
    const dir = await tempDir();
    const app = await diskApp(dir);
    const ids = await populate(app);
    const secondRecord = await app.serviceRecords.record(ids.secondVehicleId, { date: "2026-03-20", odometer: 31100, provider: "Nissan Rajagiriya", workTypes: ["service"] });
    expect(secondRecord.status).toBe("stored");

    await expect(app.portability.deleteVehicle(ids.vehicleId, "family ev")).rejects.toThrow(/type the vehicle's name exactly/);
    expect(await app.vehicles.list()).toHaveLength(2);

    const summary = await app.portability.deleteVehicle(ids.vehicleId, "Family EV");
    expect(summary).toMatchObject({ vehicle: "Family EV", attachmentFiles: 1, removed: { vehicles: 1, charging_sessions: 3, service_records: 1, attachments: 1 } });
    expect((await app.vehicles.list()).map((v) => v.name)).toEqual(["City runabout"]);
    expect(await readdir(join(dir, "attachments"))).toEqual([]);

    const files = unpack((await app.portability.exportZip()).bytes);
    expect(readTable(files, "charging_sessions")).toEqual([]);
    expect(readTable(files, "service_records")).toHaveLength(1);
    expect(readTable(files, "measurements").every((m) => m["vehicle_id"] === ids.secondVehicleId)).toBe(true);
    expect(readTable(files, "agent_audit")).toEqual([]); // the audit entry was about the deleted vehicle
    expect((await app.portability.integrity()).ok).toBe(true);
    await expect(app.portability.deleteVehicle("nope", "x")).rejects.toThrow(/not found/);
  });
});

describe("spreadsheet export", () => {
  it("gives one CSV per record type with a header row and one row per record, in readable units", async () => {
    const app = await emptyApp();
    const ids = await populate(app);
    await app.charging.update(ids.sessionIds[0]!, { sourceName: '=HYPERLINK("http://evil")' });
    const files = unpack(await app.portability.csvZip());
    expect(Object.keys(files).sort()).toEqual(["charging_sessions.csv", "measurements.csv", "odometer_readings.csv", "service_records.csv"]);
    const lines = (name: string) => new TextDecoder().decode(files[name]!).replace(/^﻿/, "").trim().split("\r\n");

    const sessions = lines("charging_sessions.csv");
    expect(sessions[0]).toBe("vehicle,started_at_utc,duration_minutes,charger_energy_kwh,battery_energy_kwh,battery_energy_basis,odometer,distance_unit,category,charging_type,source,cost,currency,start_soc_percent,end_soc_percent,peak_power_kw,temperature_c,id");
    expect(sessions).toHaveLength(4); // header + 3
    expect(sessions[2]).toContain("Family EV,2026-03-02T18:00:00.000Z,60,20,18,measured,1200,km,home,AC,Home wallbox,600,LKR,30,80");
    expect(sessions.join("\n")).toContain("\"'=HYPERLINK(\"\"http://evil\"\")\""); // formula neutralised, quotes escaped

    const service = lines("service_records.csv");
    expect(service).toHaveLength(2);
    expect(service[1]).toContain("BYD Colombo,service; wheel alignment");
    expect(service[1]).toContain("wheel alignment: at 5000");
    expect(service[1]).toContain(",18500,LKR");
    expect(lines("odometer_readings.csv").length).toBeGreaterThan(5);
    const measurements = lines("measurements.csv");
    expect(measurements[0]).toMatch(/^vehicle,observed_at_utc,metric,value/);
    expect(measurements.some((l) => l.includes("12V battery voltage"))).toBe(true);
  });
});

describe("backups", () => {
  const source = (dir: string) => ({ databaseFile: join(dir, "vehicle.db"), attachmentsDir: join(dir, "attachments") });

  it("makes a verified backup of the database and the attachments, with the app still running", async () => {
    const dir = await tempDir();
    const app = await diskApp(dir);
    await populate(app);
    const result = await app.portability.backups.create();
    expect(result).toMatchObject({ valid: true, problems: [], manifest: { counts: { vehicles: 2, charging_sessions: 3, attachments: 1 }, attachments: { files: 1 } } });
    const listing = await app.portability.backups.list();
    expect(listing.backups).toEqual([expect.objectContaining({ name: result.name, valid: true, attachmentFiles: 1 })]);
    expect(await readdir(join(dir, "backups", result.name))).toEqual(expect.arrayContaining(["vehicle.db", "attachments", "backup.json", "verification.json"]));
    await app.vehicles.register({ name: "Still working", make: "A", model: "B", year: 2020, powertrain: "EV" }); // the app was not stopped
  });

  it("keeps the newest N valid backups and removes older ones", async () => {
    const dir = await tempDir();
    const clock = { now: "2026-03-01T00:00:00.000Z" };
    const app = await diskApp(dir, clock);
    await populate(app);
    const backups = join(dir, "backups");
    for (let day = 1; day <= 4; day++) {
      clock.now = `2026-03-0${day}T02:00:00.000Z`;
      await createBackup(source(dir), backups, () => clock.now);
    }
    expect((await listBackups(backups)).length).toBe(4);
    const removed = await pruneBackups(backups, 2);
    expect(removed).toHaveLength(2);
    expect((await listBackups(backups)).map((b) => b.createdAt)).toEqual(["2026-03-04T02:00:00.000Z", "2026-03-03T02:00:00.000Z"]);
  });

  it("reports a backup that fails verification, does not count it as valid, and keeps the good ones", async () => {
    const dir = await tempDir();
    const clock = { now: "2026-03-01T02:00:00.000Z" };
    const app = await diskApp(dir, clock);
    const ids = await populate(app);
    const backups = join(dir, "backups");
    const good = await runScheduledBackup(source(dir), backups, 3, () => clock.now);
    expect(good).toMatchObject({ lastOk: true, lastError: null });

    // A document disappears from disk: the next backup cannot be complete, and says so.
    const row = new Database(join(dir, "vehicle.db"), { readonly: true }).prepare("select storage_name from attachments where id = ?").get(ids.attachmentId) as { storage_name: string };
    await rm(join(dir, "attachments", row.storage_name));
    clock.now = "2026-03-02T02:00:00.000Z";
    const bad = await runScheduledBackup(source(dir), backups, 3, () => clock.now);
    expect(bad).toMatchObject({ lastOk: false, lastError: expect.stringMatching(/failed verification.*report\.pdf.*missing from the backup/) });
    const listing = await listBackups(backups);
    expect(listing.filter((b) => b.valid)).toHaveLength(1);
    expect(listing.find((b) => !b.valid)!.name).toMatch(/\.FAILED$/);
    expect(JSON.parse(await readFile(join(backups, "status.json"), "utf8")).lastOk).toBe(false);
  });

  it("detects a backup whose database was damaged afterwards", async () => {
    const dir = await tempDir();
    const app = await diskApp(dir);
    await populate(app);
    const { name } = await app.portability.backups.create();
    const file = join(dir, "backups", name, "vehicle.db");
    await writeFile(file, Buffer.concat([await readFile(file), Buffer.from("x")]));
    expect(await verifyBackup(join(dir, "backups", name), () => "2026-03-01T00:00:00.000Z")).toMatchObject({ ok: false, problems: [expect.stringMatching(/does not match its checksum/)] });
  });
});

describe("restore", () => {
  async function backupOf(dir: string) {
    const app = await diskApp(dir);
    const ids = await populate(app);
    const result = await app.portability.backups.create();
    const exportBefore = unpack((await app.portability.exportZip()).bytes);
    await app.close();
    return { ids, backupDir: join(dir, "backups", result.name), exportBefore };
  }

  it("restores into a clean installation and matches the original, documents included", async () => {
    const source = await tempDir();
    const { backupDir, exportBefore } = await backupOf(source);
    const clean = await tempDir();
    await mkdir(clean, { recursive: true });
    const outcome = await restoreBackup({ dataDir: clean, backupDir, confirm: true, now: () => "2026-03-10T00:00:00.000Z" });
    expect(outcome.safetyCopy).toBeNull(); // nothing was there to protect

    const restored = await diskApp(clean);
    const after = unpack((await restored.portability.exportZip()).bytes);
    for (const table of Object.keys(JSON.parse(new TextDecoder().decode(exportBefore["manifest.json"]!)).tables)) {
      expect(readTable(after, table), table).toEqual(readTable(exportBefore, table));
    }
    const doc = Object.keys(exportBefore).find((n) => n.startsWith("attachments/"))!;
    expect(Buffer.from(after[doc]!).equals(Buffer.from(PDF))).toBe(true);
    expect((await restored.portability.integrity()).ok).toBe(true);
  });

  it("asks for confirmation, saves a safety copy of what it replaces, and restores completely", async () => {
    const source = await tempDir();
    const { backupDir } = await backupOf(source);

    const target = await tempDir();
    const existing = await diskApp(target);
    await existing.vehicles.register({ name: "Current data", make: "A", model: "B", year: 2020, powertrain: "EV" });
    await existing.close();

    await expect(restoreBackup({ dataDir: target, backupDir, confirm: false, now: () => "2026-03-10T00:00:00.000Z" })).rejects.toThrow(/confirm/);
    expect((await (await diskApp(target)).vehicles.list()).map((v) => v.name)).toEqual(["Current data"]);
    await closeTestApps();

    const outcome = await restoreBackup({ dataDir: target, backupDir, confirm: true, now: () => "2026-03-10T00:00:00.000Z" });
    expect(outcome.safetyCopy).toMatch(/safety-20260310-000000$/);

    const after = await diskApp(target);
    expect((await after.vehicles.list()).map((v) => v.name).sort()).toEqual(["City runabout", "Family EV"]);
    // The state that was replaced is kept, and is itself a restorable backup.
    const safety = await listBackups(join(target, "safety"));
    expect(safety).toHaveLength(1);
    expect((await verifyBackup(outcome.safetyCopy!, () => "now")).ok).toBe(true);
    const old = new Database(join(outcome.safetyCopy!, "vehicle.db"), { readonly: true });
    expect((old.prepare("select name from vehicles").all() as Array<{ name: string }>).map((v) => v.name)).toEqual(["Current data"]);
    old.close();
  });

  it("refuses a damaged backup and leaves the current data exactly as it was", async () => {
    const source = await tempDir();
    const { backupDir } = await backupOf(source);
    await writeFile(join(backupDir, "vehicle.db"), "not a database");

    const target = await tempDir();
    const existing = await diskApp(target);
    await existing.vehicles.register({ name: "Keep me", make: "A", model: "B", year: 2020, powertrain: "EV" });
    await existing.close();

    await expect(restoreBackup({ dataDir: target, backupDir, confirm: true, now: () => "2026-03-10T00:00:00.000Z" })).rejects.toThrow(/cannot be restored, and your current data was not touched/);
    expect((await (await diskApp(target)).vehicles.list()).map((v) => v.name)).toEqual(["Keep me"]);
    expect(await readdir(target)).not.toContain("safety"); // refused before anything was done
  });

  it("carries out a restore requested from the running app at the next start, and reports one that cannot be done", async () => {
    const source = await tempDir();
    const { backupDir } = await backupOf(source);
    const target = await tempDir();
    const app = await diskApp(target);
    await app.vehicles.register({ name: "Before", make: "A", model: "B", year: 2020, powertrain: "EV" });
    await requestRestore(target, backupDir, () => "2026-03-10T00:00:00.000Z");
    expect(await pendingRestore(target)).toMatchObject({ backupDir });
    await app.close();

    expect(await applyPendingRestore(target, () => "2026-03-10T00:00:00.000Z")).toEqual({ applied: true });
    expect(await pendingRestore(target)).toBeNull();
    expect((await (await diskApp(target)).vehicles.list()).map((v) => v.name).sort()).toEqual(["City runabout", "Family EV"]);
    await closeTestApps();

    await writeFile(join(target, "restore-pending.json"), JSON.stringify({ backupDir: join(target, "no-such-backup"), requestedAt: "x" }));
    const failed = await applyPendingRestore(target, () => "2026-03-11T00:00:00.000Z");
    expect(failed.applied).toBe(false);
    expect(failed.error).toMatch(/cannot be restored/);
    expect((await (await diskApp(target)).vehicles.list()).length).toBe(2); // unchanged
  });
});
