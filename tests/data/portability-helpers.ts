import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { unzipSync, zipSync } from "fflate";
import { createApp, type App } from "../../src/app.js";
import { stored, testApp } from "../helpers.js";

const dirs: string[] = [];
const apps: App[] = [];

export async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "logbook-test-"));
  dirs.push(dir);
  return dir;
}

export async function cleanup(): Promise<void> {
  while (apps.length) await apps.pop()!.close().catch(() => undefined);
  while (dirs.length) await rm(dirs.pop()!, { recursive: true, force: true });
}

/** An application on disk in a folder, with a controllable clock. */
export async function diskApp(dir: string, clock: { now: string } = { now: "2026-03-01T00:00:00.000Z" }): Promise<App & { clock: { now: string } }> {
  const app = await createApp({ filename: join(dir, "vehicle.db"), now: () => clock.now });
  apps.push(app);
  return Object.assign(app, { clock });
}

export const PDF = new TextEncoder().encode("%PDF-1.4\ngarage report\n%%EOF");

export interface Populated {
  vehicleId: string;
  secondVehicleId: string;
  sessionIds: string[];
  recordId: string;
  attachmentId: string;
}

/** A realistic spread of data: two vehicles, charges, checks, a service visit with details and a document, config and an audit entry. */
export async function populate(app: App): Promise<Populated> {
  const vehicle = await app.vehicles.register({ name: "Family EV", make: "BYD", model: "Atto 3", year: 2024, powertrain: "EV", ratedCapacityKwh: 60.5, vin: "LC0CE4CB2R1000123" });
  const second = await app.vehicles.register({ name: "City runabout", make: "Nissan", model: "Leaf", year: 2021, powertrain: "EV" });
  const sessionIds: string[] = [];
  for (let i = 0; i < 3; i++) {
    const session = stored(
      await app.charging.record(vehicle.id, {
        startedAt: `2026-03-0${i + 1}T18:00:00Z`, durationMinutes: 60, chargerEnergyKwh: 20, batteryEnergyKwh: 18, odometer: 1000 + i * 200,
        category: "home", chargingType: "AC", sourceName: "Home wallbox", startSocPercent: 30, endSocPercent: 80, cost: { amount: 600, currency: "LKR" },
      }),
    );
    sessionIds.push(session.id);
    stored(await app.measurements.weeklyCheck(vehicle.id, { recordedAt: `2026-03-0${i + 1}T08:00:00Z`, odometer: 990 + i * 200, socPercent: 50, voltage12V: 12.6 - i * 0.05, twelveVoltRestState: "at_rest" }));
  }
  const record = stored(
    await app.serviceRecords.record(vehicle.id, {
      date: "2026-03-12", odometer: 1600, provider: "BYD Colombo", jobNumber: "J-1042", cost: { amount: 18500, currency: "LKR" },
      workTypes: ["service", { name: "wheel alignment", nextDueOdometer: 5000 }],
      keyValues: [{ key: "12V battery voltage", value: "12.5", unit: "V" }, { key: "front left camber", value: "-0.6", unit: "deg", group: "wheel alignment", phase: "after" }],
    }),
  );
  const attachment = await app.serviceRecords.attachments.add(record.id, { fileName: "report.pdf", mediaType: "application/pdf", bytes: PDF });
  const keyValue = record.keyValues[0]!;
  await app.serviceRecords.keyValues.update(keyValue.id, { attachmentId: attachment.id });
  stored(await app.measurements.weeklyCheck(second.id, { recordedAt: "2026-03-05T08:00:00Z", odometer: 31000, socPercent: 70 }));
  await app.settings.set("dueSoonDays", 45);
  await app.agent.issueToken();
  await app.agent.audit.record({ tool: "record_charging_session", action: "create", entityType: "charging_session", entityId: sessionIds[0]!, vehicleId: vehicle.id, previous: null, next: { x: 1 } });
  return { vehicleId: vehicle.id, secondVehicleId: second.id, sessionIds, recordId: record.id, attachmentId: attachment.id };
}

export const emptyApp = () => testApp();

/** Unzips a package into a plain map of path -> bytes. */
export function unpack(zip: Uint8Array): Record<string, Uint8Array> {
  return unzipSync(zip);
}

export function pack(files: Record<string, Uint8Array>): Uint8Array {
  return zipSync(files);
}

const decoder = new TextDecoder();
const encoder = new TextEncoder();

export function readTable(files: Record<string, Uint8Array>, table: string): Array<Record<string, unknown>> {
  return JSON.parse(decoder.decode(files[`data/${table}.json`]!));
}

/** Replaces a table file and keeps the manifest's checksum honest, so the package stays valid and only the records change. */
export async function withTable(files: Record<string, Uint8Array>, table: string, rows: Array<Record<string, unknown>>): Promise<Record<string, Uint8Array>> {
  const { createHash } = await import("node:crypto");
  const text = `${JSON.stringify(rows, null, 1)}\n`;
  const manifest = JSON.parse(decoder.decode(files["manifest.json"]!));
  manifest.checksums[`data/${table}.json`] = createHash("sha256").update(text).digest("hex");
  manifest.tables[table].rows = rows.length;
  return { ...files, [`data/${table}.json`]: encoder.encode(text), "manifest.json": encoder.encode(JSON.stringify(manifest)) };
}

export function withManifest(files: Record<string, Uint8Array>, change: (manifest: Record<string, any>) => void): Record<string, Uint8Array> {
  const manifest = JSON.parse(decoder.decode(files["manifest.json"]!));
  change(manifest);
  return { ...files, "manifest.json": encoder.encode(JSON.stringify(manifest)) };
}
