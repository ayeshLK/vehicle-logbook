import { afterEach, describe, expect, it } from "vitest";
import { PackageError } from "../../src/data/index.js";
import { closeTestApps } from "../helpers.js";
import { PDF, cleanup, emptyApp, pack, populate, readTable, unpack, withManifest, withTable } from "./portability-helpers.js";

afterEach(async () => {
  await closeTestApps();
  await cleanup();
});

async function exported() {
  const source = await emptyApp();
  const ids = await populate(source);
  const { bytes, manifest } = await source.portability.exportZip();
  return { source, ids, bytes, manifest, files: unpack(bytes) };
}

describe("full export", () => {
  it("contains every record type, the settings, the audit trail, the attachments and the schema version", async () => {
    const { manifest, files } = await exported();
    for (const table of ["vehicles", "odometer_readings", "charging_sources", "charging_sessions", "work_types", "service_records", "service_record_work_types", "service_key_values", "service_key_value_changes", "attachments", "metrics", "metric_aliases", "measurements", "measurement_changes", "settings", "agent_audit"]) {
      expect(manifest.tables[table], table).toBeDefined();
      expect(files[`data/${table}.json`], table).toBeDefined();
    }
    expect(manifest).toMatchObject({ format: "vehicle-logbook-export", schemaVersion: expect.stringMatching(/^0009_/), attachments: { count: 1, missingFiles: [] } });
    expect(manifest.tables["vehicles"]!.rows).toBe(2);
    expect(manifest.tables["charging_sessions"]!.rows).toBe(3);
    expect(readTable(files, "settings")).toEqual([expect.objectContaining({ key: "dueSoonDays", value: "45" })]);
    expect(readTable(files, "agent_audit")).toHaveLength(1);
    expect(files["README.txt"]).toBeDefined();
    expect(Object.keys(files).filter((n) => n.startsWith("attachments/"))).toHaveLength(1);
  });

  it("holds no credentials", async () => {
    const { manifest, files } = await exported();
    expect(manifest.tables["agent_access"]).toBeUndefined();
    expect(manifest.excluded).toContain("agent_access");
    const everything = Object.values(files).map((b) => new TextDecoder("utf-8", { fatal: false }).decode(b)).join("\n");
    expect(everything).not.toMatch(/token_hash|evl_/);
  });
});

describe("round trip", () => {
  it("importing an export into an empty installation reproduces every record, its history, provenance and the documents", async () => {
    const { bytes, files } = await exported();
    const target = await emptyApp();
    const outcome = await target.portability.importPackage({ zip: bytes });
    expect(outcome).toMatchObject({ stored: true, report: { clean: true, problems: [], skipped: [] } });
    expect(outcome.imported!.attachments).toBe(1);

    const again = unpack((await target.portability.exportZip()).bytes);
    const tables = Object.keys(JSON.parse(new TextDecoder().decode(files["manifest.json"]!)).tables);
    for (const table of tables) expect(readTable(again, table), table).toEqual(readTable(files, table));
    const attachmentName = Object.keys(files).find((n) => n.startsWith("attachments/"))!;
    expect(Buffer.from(again[attachmentName]!).equals(Buffer.from(files[attachmentName]!))).toBe(true);

    // And it works as a live installation, not just as data.
    const vehicles = await target.vehicles.list();
    const vehicle = vehicles.find((v) => v.name === "Family EV")!;
    expect(await target.charging.list(vehicle.id)).toHaveLength(3);
    expect((await target.settings.getAll()).dueSoonDays).toBe(45);
    const history = await target.metrics.history(vehicle.id, "12V battery voltage");
    expect(history.points.length).toBeGreaterThan(0);
  });
});

describe("validating before importing", () => {
  it("reports a record with text in a numeric field, stores nothing, and keeps the installation untouched", async () => {
    const { bytes, ids, files } = await exported();
    const sessions = readTable(files, "charging_sessions");
    sessions[1]!["charger_energy_wh"] = "twenty";
    const bad = pack(await withTable(files, "charging_sessions", sessions));
    expect(bytes.length).toBeGreaterThan(0);

    const target = await emptyApp();
    const preview = await target.portability.previewImport({ zip: bad });
    expect(preview.clean).toBe(false);
    expect(preview.problems).toEqual([expect.objectContaining({ table: "charging_sessions", id: sessions[1]!["id"], kind: "typing", reason: expect.stringMatching(/charger_energy_wh must be a whole number, not text "twenty"/) })]);
    expect(await target.vehicles.list()).toHaveLength(0);

    // The default is to reject the whole import.
    const rejected = await target.portability.importPackage({ zip: bad });
    expect(rejected).toMatchObject({ stored: false, notStoredBecause: expect.stringMatching(/nothing was imported/) });
    expect(rejected.report.problems).toHaveLength(1);
    expect(await target.vehicles.list()).toHaveLength(0);
    expect(ids.sessionIds).toHaveLength(3);
  });

  it("goes ahead without a further choice when the file is clean", async () => {
    const { bytes } = await exported();
    const target = await emptyApp();
    const report = await target.portability.previewImport({ zip: bytes });
    expect(report).toMatchObject({ clean: true, problems: [], skipped: [], clearedLinks: [] });
    expect((await target.portability.importPackage({ zip: bytes })).stored).toBe(true);
  });

  it("reports out-of-range values, missing required values and duplicates with the reason", async () => {
    const { files } = await exported();
    const sessions = readTable(files, "charging_sessions");
    sessions[0]!["start_soc_percent"] = 130; // outside 0-100
    sessions[1]!["duration_minutes"] = null; // required
    sessions[2]!["id"] = sessions[1]!["id"]; // duplicate id
    const target = await emptyApp();
    const preview = await target.portability.previewImport({ zip: pack(await withTable(files, "charging_sessions", sessions)) });
    const reasons = preview.problems.map((p) => `${p.kind}: ${p.reason}`);
    expect(reasons.some((r) => /typing: a value is outside what is allowed/.test(r))).toBe(true);
    expect(reasons.some((r) => /duration_minutes is required/.test(r))).toBe(true);
    expect(preview.problems.length).toBeGreaterThanOrEqual(2);
  });

  it("will not import into an installation that already has vehicles", async () => {
    const { bytes } = await exported();
    const target = await emptyApp();
    await target.vehicles.register({ name: "Existing", make: "A", model: "B", year: 2020, powertrain: "EV" });
    await expect(target.portability.importPackage({ zip: bytes })).rejects.toThrow(/already has vehicles/);
    expect((await target.vehicles.list()).map((v) => v.name)).toEqual(["Existing"]);
  });
});

describe("skipping invalid records", () => {
  it("skips a failing session and the odometer reading it created, and lists both", async () => {
    const { files } = await exported();
    const sessions = readTable(files, "charging_sessions");
    const bad = sessions[0]!;
    bad["battery_energy_wh"] = "lots";
    const target = await emptyApp();
    const outcome = await target.portability.importPackage({ zip: pack(await withTable(files, "charging_sessions", sessions)) }, "skip");

    expect(outcome.stored).toBe(true);
    const skipped = outcome.report.skipped;
    expect(skipped.find((s) => s.table === "charging_sessions" && s.id === bad["id"])).toMatchObject({ direct: true, dependentCount: 1 });
    const reading = skipped.find((s) => s.table === "odometer_readings");
    expect(reading).toMatchObject({ direct: false, causedBy: { table: "charging_sessions", id: bad["id"] } });
    expect(skipped).toHaveLength(2);

    const all = (await target.vehicles.list()).flatMap((v) => v.name === "Family EV" ? [v] : []);
    expect(await target.charging.list(all[0]!.id)).toHaveLength(2);
    expect((await target.odometer.history(all[0]!.id)).some((r) => r.originId === bad["id"])).toBe(false);
  });

  it("skips a failing service record with its details, measurements, work types, reading and documents", async () => {
    const { files, ids } = await exported();
    const records = readTable(files, "service_records");
    records[0]!["service_advisor"] = 42; // text expected
    const target = await emptyApp();
    const outcome = await target.portability.importPackage({ zip: pack(await withTable(files, "service_records", records)) }, "skip");

    const byTable = (t: string) => outcome.report.skipped.filter((s) => s.table === t);
    expect(byTable("service_records")).toEqual([expect.objectContaining({ id: ids.recordId, direct: true })]);
    expect(byTable("service_key_values").length).toBe(2);
    expect(byTable("service_record_work_types").length).toBe(2);
    expect(byTable("attachments")).toHaveLength(1);
    expect(byTable("odometer_readings")).toHaveLength(1);
    expect(byTable("measurements").length).toBeGreaterThanOrEqual(1); // the 12V reading mirrors as a measurement
    expect(byTable("service_key_values").every((s) => !s.direct)).toBe(true);
    expect(outcome.report.skipped.find((s) => s.id === ids.recordId)!.dependentCount).toBe(outcome.report.skipped.length - 1);

    const vehicles = await target.vehicles.list();
    const family = vehicles.find((v) => v.name === "Family EV")!;
    expect(await target.serviceRecords.list(family.id)).toHaveLength(0);
    expect(await target.charging.list(family.id)).toHaveLength(3); // everything else came across
  });

  it("skips a failing vehicle with everything it owns and says how many records that is", async () => {
    const { files, ids } = await exported();
    const vehicles = readTable(files, "vehicles");
    vehicles.find((v) => v["id"] === ids.vehicleId)!["year"] = "last year";
    const target = await emptyApp();
    const outcome = await target.portability.importPackage({ zip: pack(await withTable(files, "vehicles", vehicles)) }, "skip");

    const vehicleEntry = outcome.report.skipped.find((s) => s.table === "vehicles")!;
    expect(vehicleEntry).toMatchObject({ id: ids.vehicleId, direct: true });
    // 3 sessions + 3 weekly checks (readings) + 3 session readings + visit + its reading + details + measurements + document ...
    expect(vehicleEntry.dependentCount).toBeGreaterThan(15);
    expect(outcome.report.skipped.filter((s) => !s.direct).every((s) => s.causedBy)).toBe(true);
    expect((await target.vehicles.list()).map((v) => v.name)).toEqual(["City runabout"]);
  });

  it("skips an altered attachment, keeps the record, and clears and names the link", async () => {
    const { files, ids } = await exported();
    const name = Object.keys(files).find((n) => n.startsWith("attachments/"))!;
    const altered = { ...files, [name]: new TextEncoder().encode("%PDF-1.4\ngarage rePort\n%%EOF") };
    const target = await emptyApp();

    // By default it is rejected.
    const rejected = await target.portability.importPackage({ zip: pack(altered) });
    expect(rejected.stored).toBe(false);
    expect(rejected.report.problems).toEqual([expect.objectContaining({ table: "attachments", kind: "attachment", reason: expect.stringMatching(/does not match its checksum/) })]);

    const outcome = await target.portability.importPackage({ zip: pack(altered) }, "skip");
    expect(outcome.stored).toBe(true);
    expect(outcome.report.skipped).toEqual([expect.objectContaining({ table: "attachments", direct: true })]);
    expect(outcome.report.clearedLinks).toEqual([expect.objectContaining({ table: "service_key_values", column: "attachment_id", attachmentId: ids.attachmentId })]);

    const family = (await target.vehicles.list()).find((v) => v.name === "Family EV")!;
    const record = (await target.serviceRecords.list(family.id))[0]!;
    expect(record.keyValues.every((k) => k.attachmentId === null)).toBe(true);
    expect(record.attachments).toHaveLength(0);
  });

  it("treats a missing attachment file the same way", async () => {
    const { files } = await exported();
    const name = Object.keys(files).find((n) => n.startsWith("attachments/"))!;
    const { [name]: _gone, ...without } = files;
    const target = await emptyApp();
    const preview = await target.portability.previewImport({ zip: pack(without) });
    expect(preview.problems).toEqual([expect.objectContaining({ kind: "attachment", reason: expect.stringMatching(/missing from the package/) })]);
  });

  it("reports a record that refers to something not in the file", async () => {
    const { files } = await exported();
    const sessions = readTable(files, "charging_sessions");
    sessions[0]!["vehicle_id"] = "no-such-vehicle";
    const target = await emptyApp();
    const preview = await target.portability.previewImport({ zip: pack(await withTable(files, "charging_sessions", sessions)) });
    expect(preview.problems).toContainEqual(expect.objectContaining({ table: "charging_sessions", kind: "referential", reason: expect.stringMatching(/vehicle_id refers to vehicles no-such-vehicle/) }));
  });
});

describe("schema versions and damaged packages", () => {
  /** What an export from before the battery-energy-basis change looked like: no basis column and none of its built-in metrics. */
  async function asOf0008(files: Record<string, Uint8Array>) {
    const sessions = readTable(files, "charging_sessions").map(({ battery_energy_basis: _basis, ...rest }) => rest);
    const metrics = readTable(files, "metrics").filter((m) => !String(m["derived_key"]).startsWith("charger_energy_per_point"));
    let older = await withTable(files, "charging_sessions", sessions);
    older = await withTable(older, "metrics", metrics);
    return withManifest(older, (m) => {
      m.schemaVersion = "0008_agent_access";
    });
  }

  it("imports an export from the previous version, migrating it forward and marking its charges as measured", async () => {
    const { files } = await exported();
    const target = await emptyApp();
    const outcome = await target.portability.importPackage({ zip: pack(await asOf0008(files)) });
    expect(outcome).toMatchObject({ stored: true, report: { schemaVersion: "0008_agent_access", clean: true } });
    const family = (await target.vehicles.list()).find((v) => v.name === "Family EV")!;
    const sessions = await target.charging.list(family.id);
    expect(sessions).toHaveLength(3);
    expect(sessions.every((s) => s.batteryEnergyBasis === "measured")).toBe(true);
    expect((await target.metrics.list()).some((m) => m.derivedKey === "charger_energy_per_point_ac")).toBe(true);
  });

  it("imports an export from an older version by migrating it forward", async () => {
    const { files } = await exported();
    const withoutBasis = await asOf0008(files);
    const older = withManifest(
      (() => {
        const copy = { ...withoutBasis };
        delete copy["data/agent_audit.json"]; // this table did not exist yet
        return copy;
      })(),
      (m) => {
        m.schemaVersion = "0007_metrics_and_measurements";
        delete m.tables["agent_audit"];
        delete m.checksums["data/agent_audit.json"];
      },
    );
    const target = await emptyApp();
    const outcome = await target.portability.importPackage({ zip: pack(older) });
    expect(outcome).toMatchObject({ stored: true, report: { schemaVersion: "0007_metrics_and_measurements", clean: true } });
    expect(await target.vehicles.list()).toHaveLength(2);
    expect((await target.agent.audit.list()).entries).toEqual([]); // the newer table exists, empty
  });

  it("refuses an export from a newer version and stores nothing", async () => {
    const { files } = await exported();
    const newer = withManifest(files, (m) => {
      m.schemaVersion = "0099_from_the_future";
    });
    const target = await emptyApp();
    await expect(target.portability.importPackage({ zip: pack(newer) })).rejects.toThrow(/newer version of the logbook/);
    const newerFormat = withManifest(files, (m) => {
      m.formatVersion = 99;
    });
    await expect(target.portability.importPackage({ zip: pack(newerFormat) })).rejects.toThrow(/newer version/);
    expect(await target.vehicles.list()).toHaveLength(0);
  });

  it("refuses a package whose data file was changed after export, and one that is not an export at all", async () => {
    const { files } = await exported();
    const tampered = { ...files, "data/vehicles.json": new TextEncoder().encode("[]") };
    const target = await emptyApp();
    await expect(target.portability.importPackage({ zip: pack(tampered) })).rejects.toThrow(/damaged: data\/vehicles.json/);
    await expect(target.portability.importPackage({ zip: pack({ "hello.txt": new TextEncoder().encode("hi") }) })).rejects.toThrow(PackageError);
    await expect(target.portability.importPackage({ zip: new Uint8Array([1, 2, 3]) })).rejects.toThrow(/not a readable zip/);
    expect(await target.vehicles.list()).toHaveLength(0);
    expect(PDF.length).toBeGreaterThan(0);
  });
});
