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

import { createHash } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import {
  ConflictError,
  IntegrityError,
  NotFoundError,
  RecordsClosedError,
  ValidationError,
  type ServiceRecordInput,
} from "../../src/core/index.js";
import type { App } from "../../src/app.js";
import { createMemoryAttachmentStore } from "../../src/data/index.js";
import { closeTestApps, registerVehicle, stored, testApp } from "../helpers.js";

afterEach(closeTestApps);

const encoder = new TextEncoder();
const pdf = (text = "service report") => encoder.encode(`%PDF-1.4\n${text}\n%%EOF`);
const png = () => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
const jpeg = () => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46]);
const heic = () => new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63, 0, 0, 0, 0]);

const visit: ServiceRecordInput = {
  date: "2026-03-12",
  odometer: 10000,
  provider: "Station X",
  workTypes: ["service"],
};

function record(app: App, vehicleId: string, overrides: Partial<ServiceRecordInput> = {}, confirm = false) {
  return app.serviceRecords.record(vehicleId, { ...visit, ...overrides }, { confirm });
}

async function setup() {
  const store = createMemoryAttachmentStore();
  const app = await testApp({ attachmentStore: store });
  const vehicle = await registerVehicle(app);
  return { app, vehicle, store };
}

async function issuesOf(promise: Promise<unknown>) {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(ValidationError);
  return (error as ValidationError).issues;
}

function codes(result: { status: string; warnings?: { code: string }[] }) {
  return result.status === "needs_confirmation" ? result.warnings!.map((w) => w.code) : [];
}

describe("service records (4.1)", () => {
  it("stores a visit with its required fields", async () => {
    const { app, vehicle } = await setup();
    const saved = stored(await record(app, vehicle.id));

    expect(saved).toMatchObject({
      vehicleId: vehicle.id,
      date: "2026-03-12",
      odometer: 10000,
      provider: "Station X",
      jobNumber: null,
      socPercent: null,
      notes: null,
      costMinor: null,
      confirmedDespiteWarning: false,
      keyValues: [],
      attachments: [],
    });
    expect(saved.workTypes.map((w) => w.name)).toEqual(["service"]);
    expect(await app.serviceRecords.get(saved.id)).toEqual(saved);
    expect(await app.serviceRecords.list(vehicle.id)).toHaveLength(1);
  });

  it("adds the odometer to the history tagged service, with the visit's SOC", async () => {
    const { app, vehicle } = await setup();
    const saved = stored(await record(app, vehicle.id, { socPercent: 80 }));

    const history = await app.odometer.history(vehicle.id);
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({
      value: 10000,
      socPercent: 80,
      origin: "service",
      originId: saved.id,
      recordedAt: "2026-03-12T12:00:00.000Z",
    });
  });

  it("rejects a visit missing required fields and names each one", async () => {
    const { app, vehicle } = await setup();
    const issues = await issuesOf(app.serviceRecords.record(vehicle.id, {} as never));
    expect(issues.map((i) => i.field).sort()).toEqual(["date", "odometer", "provider", "workTypes"]);
    expect(await app.serviceRecords.list(vehicle.id)).toEqual([]);
  });

  it("rejects a visit without a provider", async () => {
    const { app, vehicle } = await setup();
    const issues = await issuesOf(record(app, vehicle.id, { provider: "   " }));
    expect(issues).toEqual([{ field: "provider", message: "provider is required" }]);
  });

  it("rejects a malformed date and an out-of-range state of charge", async () => {
    const { app, vehicle } = await setup();
    await expect(record(app, vehicle.id, { date: "12/03/2026" })).rejects.toBeInstanceOf(ValidationError);
    await expect(record(app, vehicle.id, { socPercent: 120 })).rejects.toBeInstanceOf(ValidationError);
  });

  it("keeps notes exactly as written", async () => {
    const { app, vehicle } = await setup();
    const notes = "  Advisor recommends checking rear brakes next visit.\n\n  Wiper fluid topped up.  ";
    const saved = stored(await record(app, vehicle.id, { notes }));
    expect(saved.notes).toBe(notes);
    expect((await app.serviceRecords.get(saved.id)).notes).toBe(notes);
  });

  it("suggests providers used before and reuses their spelling", async () => {
    const { app, vehicle } = await setup();
    stored(await record(app, vehicle.id));
    expect(await app.serviceRecords.suggestProviders("Stat")).toEqual(["Station X"]);
    expect(await app.serviceRecords.suggestProviders("zzz")).toEqual([]);

    const again = stored(
      await record(app, vehicle.id, { provider: "  station   x ", date: "2026-06-01", odometer: 15000 }),
    );
    expect(again.provider).toBe("Station X");
  });

  it("rejects a visit after a sold vehicle's closing date and stores nothing", async () => {
    const { app, vehicle } = await setup();
    stored(await app.vehicles.close(vehicle.id, { status: "sold", date: "2026-03-01" }));
    await expect(record(app, vehicle.id)).rejects.toBeInstanceOf(RecordsClosedError);
    expect(await app.serviceRecords.list(vehicle.id)).toEqual([]);
    expect(await app.odometer.history(vehicle.id)).toEqual([]);
  });

  it("reports an unknown vehicle", async () => {
    const { app } = await setup();
    await expect(record(app, "nope")).rejects.toBeInstanceOf(NotFoundError);
  });

  it("asks for confirmation of an odometer warning and creates nothing until confirmed", async () => {
    const { app, vehicle } = await setup();
    stored(await app.odometer.record(vehicle.id, { recordedAt: "2026-03-01T08:00:00Z", value: 20000 }));

    const result = await record(app, vehicle.id, { workTypes: ["tyre replacement"] });
    expect(codes(result)).toEqual(["odometer_lower_than_previous"]);
    expect(await app.serviceRecords.list(vehicle.id)).toEqual([]);
    expect((await app.serviceRecords.workTypes.list()).map((w) => w.name)).not.toContain("tyre replacement");

    const confirmed = stored(await record(app, vehicle.id, { workTypes: ["tyre replacement"] }, true));
    expect(confirmed.confirmedDespiteWarning).toBe(true);
  });

  it("lists a vehicle's records newest visit first", async () => {
    const { app, vehicle } = await setup();
    stored(await record(app, vehicle.id, { date: "2026-01-10", odometer: 5000 }));
    stored(await record(app, vehicle.id, { date: "2026-03-12", odometer: 10000 }));
    expect((await app.serviceRecords.list(vehicle.id)).map((r) => r.date)).toEqual(["2026-03-12", "2026-01-10"]);
  });
});

describe("work types (4.2a)", () => {
  it("starts with service, wheel alignment, repair and inspection", async () => {
    const { app } = await setup();
    expect((await app.serviceRecords.workTypes.list()).map((w) => w.name)).toEqual([
      "inspection",
      "repair",
      "service",
      "wheel alignment",
    ]);
  });

  it("stores one visit carrying two work types", async () => {
    const { app, vehicle } = await setup();
    const saved = stored(
      await record(app, vehicle.id, { workTypes: ["service", "wheel alignment"], jobNumber: "J-1042" }),
    );
    expect(saved.workTypes.map((w) => w.name)).toEqual(["service", "wheel alignment"]);
    expect(await app.serviceRecords.list(vehicle.id)).toHaveLength(1);
  });

  it("rejects a visit with no work type", async () => {
    const { app, vehicle } = await setup();
    const issues = await issuesOf(record(app, vehicle.id, { workTypes: [] }));
    expect(issues[0]?.field).toBe("workTypes");
    await expect(record(app, vehicle.id, { workTypes: undefined as never })).rejects.toBeInstanceOf(ValidationError);
  });

  it("lets the owner add a work type while recording and offers it later", async () => {
    const { app, vehicle } = await setup();
    stored(await record(app, vehicle.id, { workTypes: ["tyre replacement"] }));
    expect((await app.serviceRecords.workTypes.list()).map((w) => w.name)).toContain("tyre replacement");

    stored(await record(app, vehicle.id, { date: "2026-06-01", odometer: 15000, workTypes: ["tyre replacement"] }));
    expect((await app.serviceRecords.workTypes.list()).filter((w) => w.name === "tyre replacement")).toHaveLength(1);
  });

  it("reuses an existing work type whatever the case and spacing, instead of creating a duplicate", async () => {
    const { app, vehicle } = await setup();
    const saved = stored(await record(app, vehicle.id, { workTypes: ["Wheel   Alignment", "wheel alignment"] }));
    expect(saved.workTypes.map((w) => w.name)).toEqual(["wheel alignment"]);
    expect(await app.serviceRecords.workTypes.list()).toHaveLength(4);
  });

  it("suggests existing work types as the owner types", async () => {
    const { app } = await setup();
    expect((await app.serviceRecords.workTypes.suggest("wheel")).map((w) => w.name)).toEqual(["wheel alignment"]);
    expect((await app.serviceRecords.workTypes.suggest("")).length).toBe(4);
    expect(await app.serviceRecords.workTypes.suggest("zzz")).toEqual([]);
  });

  it("adds a work type by name and returns the existing one for a repeat", async () => {
    const { app } = await setup();
    const first = await app.serviceRecords.workTypes.add("Coolant service");
    const again = await app.serviceRecords.workTypes.add("coolant  SERVICE");
    expect(again.id).toBe(first.id);
    await expect(app.serviceRecords.workTypes.add("  ")).rejects.toBeInstanceOf(ValidationError);
  });

  it("replaces a visit's work types on edit", async () => {
    const { app, vehicle } = await setup();
    const saved = stored(await record(app, vehicle.id));
    const updated = stored(await app.serviceRecords.update(saved.id, { workTypes: ["repair", "inspection"] }));
    expect(updated.workTypes.map((w) => w.name)).toEqual(["inspection", "repair"]);
  });
});

describe("key/value details (4.2, 4.3)", () => {
  it("stores a numeric detail with the original text preserved", async () => {
    const { app, vehicle } = await setup();
    const saved = stored(
      await record(app, vehicle.id, {
        keyValues: [
          { key: "tread front left", value: "5.2", unit: "mm" },
          { key: "12V battery voltage", value: "12.60", unit: "V" },
        ],
      }),
    );
    expect(saved.keyValues).toHaveLength(2);
    expect(saved.keyValues[0]).toMatchObject({ key: "tread front left", valueText: "5.2", valueNumber: 5.2, unit: "mm" });
    expect(saved.keyValues[1]).toMatchObject({ valueText: "12.60", valueNumber: 12.6 });
  });

  it("stores a non-numeric detail as text only", async () => {
    const { app, vehicle } = await setup();
    const saved = stored(await record(app, vehicle.id, { keyValues: [{ key: "coolant level", value: "OK" }] }));
    expect(saved.keyValues[0]).toMatchObject({ valueText: "OK", valueNumber: null, unit: null });
  });

  it("treats only plain numbers as numeric", async () => {
    const { app, vehicle } = await setup();
    const saved = stored(
      await record(app, vehicle.id, {
        keyValues: ["5.2 mm", "1e3", "abc", "-0.8", ".5", "+3", "5,2"].map((value, i) => ({ key: `k${i}`, value })),
      }),
    );
    expect(saved.keyValues.map((kv) => kv.valueNumber)).toEqual([null, null, null, -0.8, 0.5, 3, null]);
  });

  it("adds a detail to an existing record and keeps them in the order added", async () => {
    const { app, vehicle } = await setup();
    const saved = stored(await record(app, vehicle.id, { keyValues: [{ key: "a", value: "1" }] }));
    await app.serviceRecords.keyValues.add(saved.id, { key: "b", value: "2" });
    await app.serviceRecords.keyValues.add(saved.id, { key: "c", value: "3" });
    expect((await app.serviceRecords.get(saved.id)).keyValues.map((kv) => kv.key)).toEqual(["a", "b", "c"]);
  });

  it("keeps the previous value in the change history when a value is corrected", async () => {
    const { app, vehicle } = await setup();
    const saved = stored(
      await record(app, vehicle.id, { keyValues: [{ key: "tread front left", value: "5.2", unit: "mm" }] }),
    );
    const kv = saved.keyValues[0]!;

    app.setNow("2026-03-13T00:00:00.000Z");
    const updated = await app.serviceRecords.keyValues.update(kv.id, { value: "5.0" });
    expect(updated).toMatchObject({ valueText: "5.0", valueNumber: 5 });

    const history = await app.serviceRecords.keyValues.history(kv.id);
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({
      previousValueText: "5.2",
      newValueText: "5.0",
      changedAt: "2026-03-13T00:00:00.000Z",
    });
    expect((await app.serviceRecords.get(saved.id)).keyValues[0]?.valueText).toBe("5.0");
  });

  it("records a change of unit and several corrections in order", async () => {
    const { app, vehicle } = await setup();
    const saved = stored(await record(app, vehicle.id, { keyValues: [{ key: "pad thickness", value: "9", unit: "mm" }] }));
    const kv = saved.keyValues[0]!;
    await app.serviceRecords.keyValues.update(kv.id, { value: "8" });
    await app.serviceRecords.keyValues.update(kv.id, { unit: "cm" });
    const history = await app.serviceRecords.keyValues.history(kv.id);
    expect(history.map((h) => [h.previousValueText, h.previousUnit, h.newValueText, h.newUnit])).toEqual([
      ["9", "mm", "8", "mm"],
      ["8", "mm", "8", "cm"],
    ]);
  });

  it("adds no history entry when nothing about the value changed", async () => {
    const { app, vehicle } = await setup();
    const saved = stored(await record(app, vehicle.id, { keyValues: [{ key: "k", value: "1", unit: "mm" }] }));
    const kv = saved.keyValues[0]!;
    await app.serviceRecords.keyValues.update(kv.id, { group: "alignment" });
    expect(await app.serviceRecords.keyValues.history(kv.id)).toEqual([]);
  });

  it("removes a detail and its history", async () => {
    const { app, vehicle } = await setup();
    const saved = stored(await record(app, vehicle.id, { keyValues: [{ key: "k", value: "1" }] }));
    const kv = saved.keyValues[0]!;
    await app.serviceRecords.keyValues.update(kv.id, { value: "2" });
    await app.serviceRecords.keyValues.remove(kv.id);
    expect((await app.serviceRecords.get(saved.id)).keyValues).toEqual([]);
    await expect(app.serviceRecords.keyValues.history(kv.id)).rejects.toBeInstanceOf(NotFoundError);
  });

  it("rejects an empty key or value and reports unknown details", async () => {
    const { app, vehicle } = await setup();
    const saved = stored(await record(app, vehicle.id));
    await expect(app.serviceRecords.keyValues.add(saved.id, { key: " ", value: "1" })).rejects.toBeInstanceOf(
      ValidationError,
    );
    await expect(app.serviceRecords.keyValues.add(saved.id, { key: "k", value: "" })).rejects.toBeInstanceOf(
      ValidationError,
    );
    await expect(app.serviceRecords.keyValues.add("nope", { key: "k", value: "1" })).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await expect(app.serviceRecords.keyValues.update("nope", { value: "1" })).rejects.toBeInstanceOf(NotFoundError);
  });

  it("suggests keys used before, best matches first", async () => {
    const { app, vehicle } = await setup();
    stored(
      await record(app, vehicle.id, {
        keyValues: [
          { key: "tread front left", value: "5.2" },
          { key: "rear tread depth", value: "6" },
          { key: "coolant level", value: "OK" },
        ],
      }),
    );
    expect(await app.serviceRecords.suggestKeys("tread")).toEqual(["tread front left", "rear tread depth"]);
    expect(await app.serviceRecords.suggestKeys("COOL")).toEqual(["coolant level"]);
    expect(await app.serviceRecords.suggestKeys("")).toHaveLength(3);
    expect(await app.serviceRecords.suggestKeys("zzz")).toEqual([]);
  });

  it("reuses an earlier spelling of the same key", async () => {
    const { app, vehicle } = await setup();
    stored(await record(app, vehicle.id, { keyValues: [{ key: "Tread Front Left", value: "5.2" }] }));
    const second = stored(
      await record(app, vehicle.id, {
        date: "2026-06-01",
        odometer: 15000,
        keyValues: [{ key: "tread  front left", value: "5.0" }],
      }),
    );
    expect(second.keyValues[0]?.key).toBe("Tread Front Left");
  });
});

describe("visit identifiers and VIN check (4.3a)", () => {
  it("stores job number, advisor and technician", async () => {
    const { app, vehicle } = await setup();
    const saved = stored(
      await record(app, vehicle.id, { jobNumber: "J-1042", serviceAdvisor: "A. Perera", technician: "K. Silva" }),
    );
    expect(saved).toMatchObject({ jobNumber: "J-1042", serviceAdvisor: "A. Perera", technician: "K. Silva" });
  });

  it("warns when the report VIN differs from the vehicle's, and stores after confirmation", async () => {
    const { app } = await setup();
    const vehicle = await registerVehicle(app, { name: "With VIN", vin: "LC0ABC123456" });

    const result = await record(app, vehicle.id, { reportVin: "LC0XYZ999999" });
    expect(codes(result)).toEqual(["report_vin_mismatch"]);
    expect(await app.serviceRecords.list(vehicle.id)).toEqual([]);

    const saved = stored(await record(app, vehicle.id, { reportVin: "LC0XYZ999999" }, true));
    expect(saved).toMatchObject({ reportVin: "LC0XYZ999999", confirmedDespiteWarning: true });
  });

  it("does not warn when the VINs match regardless of case and spacing", async () => {
    const { app } = await setup();
    const vehicle = await registerVehicle(app, { name: "With VIN", vin: "LC0ABC123456" });
    stored(await record(app, vehicle.id, { reportVin: " lc0abc 123456 " }));
  });

  it("stores the report VIN without a comparison when the vehicle has no VIN", async () => {
    const { app, vehicle } = await setup();
    const saved = stored(await record(app, vehicle.id, { reportVin: "ANYTHING123" }));
    expect(saved.reportVin).toBe("ANYTHING123");
  });

  it("combines the VIN warning with other warnings in one confirmation", async () => {
    const { app } = await setup();
    const vehicle = await registerVehicle(app, { name: "With VIN", vin: "LC0ABC123456" });
    stored(await app.odometer.record(vehicle.id, { recordedAt: "2026-03-01T08:00:00Z", value: 20000 }));
    const result = await record(app, vehicle.id, { reportVin: "OTHER", odometer: 10000 });
    expect(codes(result).sort()).toEqual(["odometer_lower_than_previous", "report_vin_mismatch"]);
  });
});

describe("grouped and phased details (4.3b)", () => {
  it("records and lists a wheel alignment set with both phases", async () => {
    const { app, vehicle } = await setup();
    const saved = stored(
      await record(app, vehicle.id, {
        workTypes: ["wheel alignment"],
        keyValues: [
          { key: "front left camber", value: "-0.8", unit: "deg", group: "wheel alignment", phase: "before" },
          { key: "front left camber", value: "-0.3", unit: "deg", group: "wheel alignment", phase: "after" },
          { key: "coolant level", value: "OK" },
        ],
      }),
    );

    const alignment = saved.keyValues.filter((kv) => kv.groupLabel === "wheel alignment");
    expect(alignment.map((kv) => [kv.phase, kv.valueNumber])).toEqual([
      ["before", -0.8],
      ["after", -0.3],
    ]);
    expect(saved.keyValues[2]).toMatchObject({ groupLabel: null, phase: null });
  });

  it("can set and clear the group and phase afterwards", async () => {
    const { app, vehicle } = await setup();
    const saved = stored(await record(app, vehicle.id, { keyValues: [{ key: "toe", value: "0.1" }] }));
    const kv = saved.keyValues[0]!;
    expect(await app.serviceRecords.keyValues.update(kv.id, { group: "wheel alignment", phase: "after" })).toMatchObject({
      groupLabel: "wheel alignment",
      phase: "after",
    });
    expect(await app.serviceRecords.keyValues.update(kv.id, { group: null, phase: null })).toMatchObject({
      groupLabel: null,
      phase: null,
    });
  });

  it("rejects a phase other than before or after", async () => {
    const { app, vehicle } = await setup();
    await expect(
      record(app, vehicle.id, { keyValues: [{ key: "toe", value: "0.1", phase: "during" as never }] }),
    ).rejects.toBeInstanceOf(ValidationError);
  });
});

describe("attachments (4.4)", () => {
  it("stores a PDF unmodified and returns identical bytes", async () => {
    const { app, vehicle, store } = await setup();
    const saved = stored(await record(app, vehicle.id));
    const bytes = pdf("garage report 12 March");

    const attachment = await app.serviceRecords.attachments.add(saved.id, {
      fileName: "report.pdf",
      mediaType: "application/pdf",
      bytes,
    });

    expect(attachment).toMatchObject({
      serviceRecordId: saved.id,
      originalName: "report.pdf",
      mediaType: "application/pdf",
      sizeBytes: bytes.length,
      checksumSha256: createHash("sha256").update(bytes).digest("hex"),
    });
    expect(store.names()).toEqual([attachment.storageName]);

    const downloaded = await app.serviceRecords.attachments.read(attachment.id);
    expect(Buffer.from(downloaded.bytes).equals(Buffer.from(bytes))).toBe(true);
    expect((await app.serviceRecords.get(saved.id)).attachments.map((a) => a.id)).toEqual([attachment.id]);
  });

  it("accepts PNG, JPEG and HEIC files", async () => {
    const { app, vehicle } = await setup();
    const saved = stored(await record(app, vehicle.id));
    for (const [fileName, mediaType, bytes] of [
      ["a.png", "image/png", png()],
      ["b.jpg", "image/jpeg", jpeg()],
      ["c.heic", "image/heic", heic()],
      ["d.heif", "image/heif", heic()],
    ] as const) {
      await app.serviceRecords.attachments.add(saved.id, { fileName, mediaType, bytes });
    }
    expect(await app.serviceRecords.attachments.list(saved.id)).toHaveLength(4);
  });

  it("rejects an unsupported file type with a reason and stores nothing", async () => {
    const { app, vehicle, store } = await setup();
    const saved = stored(await record(app, vehicle.id));
    const issues = await issuesOf(
      app.serviceRecords.attachments.add(saved.id, {
        fileName: "notes.txt",
        mediaType: "text/plain",
        bytes: encoder.encode("hello"),
      }),
    );
    expect(issues[0]?.message).toMatch(/unsupported file type/);
    expect(store.names()).toEqual([]);
  });

  it("rejects a file whose declared type does not match its content", async () => {
    const { app, vehicle } = await setup();
    const saved = stored(await record(app, vehicle.id));
    const issues = await issuesOf(
      app.serviceRecords.attachments.add(saved.id, { fileName: "x.pdf", mediaType: "application/pdf", bytes: png() }),
    );
    expect(issues[0]).toMatchObject({ field: "mediaType" });
  });

  it("rejects an empty file and a file over 20 MB", async () => {
    const { app, vehicle, store } = await setup();
    const saved = stored(await record(app, vehicle.id));
    await expect(
      app.serviceRecords.attachments.add(saved.id, {
        fileName: "e.pdf",
        mediaType: "application/pdf",
        bytes: new Uint8Array(),
      }),
    ).rejects.toBeInstanceOf(ValidationError);

    const big = new Uint8Array(20 * 1024 * 1024 + 1);
    big.set(encoder.encode("%PDF-1.4"));
    const issues = await issuesOf(
      app.serviceRecords.attachments.add(saved.id, { fileName: "big.pdf", mediaType: "application/pdf", bytes: big }),
    );
    expect(issues[0]?.message).toMatch(/20 MB/);

    const atLimit = new Uint8Array(20 * 1024 * 1024);
    atLimit.set(encoder.encode("%PDF-1.4"));
    await app.serviceRecords.attachments.add(saved.id, {
      fileName: "ok.pdf",
      mediaType: "application/pdf",
      bytes: atLimit,
    });
    expect(store.names()).toHaveLength(1);
  });

  it("keeps only the file name, never a path", async () => {
    const { app, vehicle } = await setup();
    const saved = stored(await record(app, vehicle.id));
    const attachment = await app.serviceRecords.attachments.add(saved.id, {
      fileName: "../../etc/evil.pdf",
      mediaType: "application/pdf",
      bytes: pdf(),
    });
    expect(attachment.originalName).toBe("evil.pdf");
  });

  it("reports an unknown record and stores nothing", async () => {
    const { app, store } = await setup();
    await expect(
      app.serviceRecords.attachments.add("nope", { fileName: "r.pdf", mediaType: "application/pdf", bytes: pdf() }),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(store.names()).toEqual([]);
  });

  it("refuses to return a file whose bytes no longer match the stored checksum", async () => {
    const { app, vehicle, store } = await setup();
    const saved = stored(await record(app, vehicle.id));
    const attachment = await app.serviceRecords.attachments.add(saved.id, {
      fileName: "r.pdf",
      mediaType: "application/pdf",
      bytes: pdf("original"),
    });

    await store.delete(attachment.storageName);
    await store.write(attachment.storageName, pdf("tampered"));
    await expect(app.serviceRecords.attachments.read(attachment.id)).rejects.toBeInstanceOf(IntegrityError);
    await expect(app.serviceRecords.attachments.read("nope")).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe("linking a detail to its attachment (4.5)", () => {
  it("links a detail to an attachment and opens that attachment from it", async () => {
    const { app, vehicle } = await setup();
    const saved = stored(await record(app, vehicle.id, { keyValues: [{ key: "tread front left", value: "5.2" }] }));
    const bytes = pdf("report");
    const attachment = await app.serviceRecords.attachments.add(saved.id, {
      fileName: "r.pdf",
      mediaType: "application/pdf",
      bytes,
    });

    const kv = await app.serviceRecords.keyValues.update(saved.keyValues[0]!.id, { attachmentId: attachment.id });
    expect(kv.attachmentId).toBe(attachment.id);

    const reloaded = (await app.serviceRecords.get(saved.id)).keyValues[0]!;
    const opened = await app.serviceRecords.attachments.read(reloaded.attachmentId!);
    expect(Buffer.from(opened.bytes).equals(Buffer.from(bytes))).toBe(true);
  });

  it("can unlink a detail", async () => {
    const { app, vehicle } = await setup();
    const saved = stored(await record(app, vehicle.id, { keyValues: [{ key: "k", value: "1" }] }));
    const attachment = await app.serviceRecords.attachments.add(saved.id, {
      fileName: "r.pdf",
      mediaType: "application/pdf",
      bytes: pdf(),
    });
    const kvId = saved.keyValues[0]!.id;
    await app.serviceRecords.keyValues.update(kvId, { attachmentId: attachment.id });
    expect((await app.serviceRecords.keyValues.update(kvId, { attachmentId: null })).attachmentId).toBeNull();
  });

  it("refuses an attachment of a different record and an unknown attachment", async () => {
    const { app, vehicle } = await setup();
    const a = stored(await record(app, vehicle.id, { keyValues: [{ key: "k", value: "1" }] }));
    const b = stored(await record(app, vehicle.id, { date: "2026-06-01", odometer: 15000 }));
    const foreign = await app.serviceRecords.attachments.add(b.id, {
      fileName: "r.pdf",
      mediaType: "application/pdf",
      bytes: pdf(),
    });

    const kvId = a.keyValues[0]!.id;
    await expect(app.serviceRecords.keyValues.update(kvId, { attachmentId: foreign.id })).rejects.toBeInstanceOf(
      ConflictError,
    );
    await expect(app.serviceRecords.keyValues.update(kvId, { attachmentId: "nope" })).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });
});

describe("service cost (4.6)", () => {
  it("stores a paid service in minor units with its currency", async () => {
    const { app, vehicle } = await setup();
    const saved = stored(await record(app, vehicle.id, { cost: { amount: 18500, currency: "lkr" } }));
    expect(saved).toMatchObject({ costMinor: 1850000, currency: "LKR" });
  });

  it("stores a free service as zero", async () => {
    const { app, vehicle } = await setup();
    const saved = stored(await record(app, vehicle.id, { cost: { amount: 0, currency: "LKR" } }));
    expect(saved.costMinor).toBe(0);
  });

  it("keeps an absent cost absent, never zero", async () => {
    const { app, vehicle } = await setup();
    const saved = stored(await record(app, vehicle.id));
    expect(saved.costMinor).toBeNull();
    expect(saved.currency).toBeNull();
  });

  it("rejects a negative cost and a malformed currency", async () => {
    const { app, vehicle } = await setup();
    await expect(record(app, vehicle.id, { cost: { amount: -1, currency: "LKR" } })).rejects.toBeInstanceOf(ValidationError);
    await expect(record(app, vehicle.id, { cost: { amount: 1, currency: "RUPEES" } })).rejects.toBeInstanceOf(
      ValidationError,
    );
  });

  it("can add, change and clear a cost on edit, telling free apart from absent", async () => {
    const { app, vehicle } = await setup();
    const saved = stored(await record(app, vehicle.id));
    expect(stored(await app.serviceRecords.update(saved.id, { cost: { amount: 0, currency: "LKR" } })).costMinor).toBe(0);
    expect(stored(await app.serviceRecords.update(saved.id, { cost: { amount: 100, currency: "USD" } }))).toMatchObject({
      costMinor: 10000,
      currency: "USD",
    });
    expect(stored(await app.serviceRecords.update(saved.id, { cost: null })).costMinor).toBeNull();
  });
});

describe("deleting a service record (4.7)", () => {
  async function withAttachments() {
    const ctx = await setup();
    const saved = stored(
      await record(ctx.app, ctx.vehicle.id, {
        workTypes: ["service", "wheel alignment"],
        keyValues: [{ key: "tread front left", value: "5.2" }],
      }),
    );
    const attachment = await ctx.app.serviceRecords.attachments.add(saved.id, {
      fileName: "r.pdf",
      mediaType: "application/pdf",
      bytes: pdf("report"),
    });
    await ctx.app.serviceRecords.keyValues.update(saved.keyValues[0]!.id, { attachmentId: attachment.id });
    await ctx.app.serviceRecords.keyValues.update(saved.keyValues[0]!.id, { value: "5.0" });
    return { ...ctx, saved, attachment };
  }

  it("deletes the record, its details, its odometer reading and its attachments when asked to", async () => {
    const { app, vehicle, store, saved, attachment } = await withAttachments();

    await app.serviceRecords.delete(saved.id, { attachments: "delete" });

    await expect(app.serviceRecords.get(saved.id)).rejects.toBeInstanceOf(NotFoundError);
    expect(await app.serviceRecords.list(vehicle.id)).toEqual([]);
    expect(await app.odometer.history(vehicle.id)).toEqual([]);
    expect(store.names()).toEqual([]);
    await expect(app.serviceRecords.attachments.read(attachment.id)).rejects.toBeInstanceOf(NotFoundError);
    expect(await app.serviceRecords.attachments.listUnlinked()).toEqual([]);
  });

  it("keeps the attachments, unlinked and still viewable, when asked to", async () => {
    const { app, store, saved, attachment } = await withAttachments();

    await app.serviceRecords.delete(saved.id, { attachments: "keep" });

    expect(store.names()).toEqual([attachment.storageName]);
    const unlinked = await app.serviceRecords.attachments.listUnlinked();
    expect(unlinked.map((a) => [a.id, a.serviceRecordId])).toEqual([[attachment.id, null]]);
    const opened = await app.serviceRecords.attachments.read(attachment.id);
    expect(Buffer.from(opened.bytes).equals(Buffer.from(pdf("report")))).toBe(true);
  });

  it("lets a kept attachment be attached to another record, once", async () => {
    const { app, vehicle, saved, attachment } = await withAttachments();
    await app.serviceRecords.delete(saved.id, { attachments: "keep" });

    const other = stored(await record(app, vehicle.id, { date: "2026-06-01", odometer: 15000 }));
    const relinked = await app.serviceRecords.attachments.relink(attachment.id, other.id);
    expect(relinked.serviceRecordId).toBe(other.id);
    expect((await app.serviceRecords.get(other.id)).attachments.map((a) => a.id)).toEqual([attachment.id]);
    expect(await app.serviceRecords.attachments.listUnlinked()).toEqual([]);

    await expect(app.serviceRecords.attachments.relink(attachment.id, other.id)).rejects.toBeInstanceOf(ConflictError);
    await expect(app.serviceRecords.attachments.relink("nope", other.id)).rejects.toBeInstanceOf(NotFoundError);
  });

  it("requires a choice when the record has attachments, and deletes nothing until it is made", async () => {
    const { app, saved } = await withAttachments();
    const issues = await issuesOf(app.serviceRecords.delete(saved.id));
    expect(issues[0]).toMatchObject({ field: "attachments" });
    expect(issues[0]?.message).toMatch(/1 attachment/);
    expect((await app.serviceRecords.get(saved.id)).attachments).toHaveLength(1);
  });

  it("needs no choice for a record without attachments", async () => {
    const { app, vehicle } = await setup();
    const saved = stored(await record(app, vehicle.id));
    await app.serviceRecords.delete(saved.id);
    expect(await app.serviceRecords.list(vehicle.id)).toEqual([]);
  });

  it("leaves other records and their readings alone", async () => {
    const { app, vehicle } = await setup();
    const keep = stored(await record(app, vehicle.id, { date: "2026-01-10", odometer: 5000 }));
    const gone = stored(await record(app, vehicle.id));
    await app.serviceRecords.delete(gone.id);
    expect((await app.serviceRecords.list(vehicle.id)).map((r) => r.id)).toEqual([keep.id]);
    expect((await app.odometer.history(vehicle.id)).map((r) => r.originId)).toEqual([keep.id]);
  });

  it("reports an unknown record", async () => {
    const { app } = await setup();
    await expect(app.serviceRecords.delete("nope")).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe("likely duplicate warning (4.8)", () => {
  it("warns about the same job number on the same date, then stores a separate record when confirmed", async () => {
    const { app, vehicle } = await setup();
    const first = stored(await record(app, vehicle.id, { jobNumber: "J-1042" }));

    const result = await record(app, vehicle.id, { jobNumber: "j-1042", odometer: 10010 });
    expect(codes(result)).toEqual(["possible_duplicate_service"]);
    if (result.status === "needs_confirmation") {
      expect(result.warnings[0]?.details).toMatchObject({ existingServiceRecordId: first.id });
    }
    expect(await app.serviceRecords.list(vehicle.id)).toHaveLength(1);

    const second = stored(await record(app, vehicle.id, { jobNumber: "J-1042", odometer: 10010 }, true));
    expect(second.id).not.toBe(first.id);
    expect(second.confirmedDespiteWarning).toBe(true);
  });

  it("warns without a job number when date, provider and odometer all match", async () => {
    const { app, vehicle } = await setup();
    stored(await record(app, vehicle.id));
    const result = await record(app, vehicle.id, { provider: "STATION X" });
    expect(codes(result)).toEqual(["possible_duplicate_service"]);
  });

  it("does not warn when the odometer or provider differs and there is no job number", async () => {
    const { app, vehicle } = await setup();
    stored(await record(app, vehicle.id));
    stored(await record(app, vehicle.id, { odometer: 10040 }));
    stored(await record(app, vehicle.id, { provider: "Another garage", odometer: 10040 }));
  });

  it("does not warn about two visits on the same date with different job numbers", async () => {
    const { app, vehicle } = await setup();
    stored(await record(app, vehicle.id, { jobNumber: "J-1" }));
    stored(await record(app, vehicle.id, { jobNumber: "J-2" }));
  });

  it("does not treat a new record with a job number as a duplicate of one without", async () => {
    const { app, vehicle } = await setup();
    stored(await record(app, vehicle.id));
    stored(await record(app, vehicle.id, { jobNumber: "J-9" }));
  });

  it("ignores records of other vehicles and other dates", async () => {
    const { app, vehicle } = await setup();
    const other = await registerVehicle(app, { name: "Second car" });
    stored(await record(app, vehicle.id, { jobNumber: "J-1" }));
    stored(await record(app, other.id, { jobNumber: "J-1" }));
    stored(await record(app, vehicle.id, { jobNumber: "J-1", date: "2026-04-01", odometer: 11000 }));
  });

  it("does not treat a record as a duplicate of itself when edited, but flags an edit that matches another", async () => {
    const { app, vehicle } = await setup();
    const first = stored(await record(app, vehicle.id, { jobNumber: "J-1" }));
    stored(await app.serviceRecords.update(first.id, { technician: "K. Silva" }));

    const second = stored(await record(app, vehicle.id, { jobNumber: "J-2", odometer: 10010 }));
    expect(codes(await app.serviceRecords.update(second.id, { jobNumber: "J-1" }))).toEqual([
      "possible_duplicate_service",
    ]);
  });
});

describe("editing a service record", () => {
  it("corrects fields and the linked odometer reading follows without a duplicate", async () => {
    const { app, vehicle } = await setup();
    const saved = stored(await record(app, vehicle.id));

    app.setNow("2026-03-13T00:00:00.000Z");
    const updated = stored(
      await app.serviceRecords.update(saved.id, { odometer: 10050, date: "2026-03-13", socPercent: 75, jobNumber: "J-7" }),
    );
    expect(updated).toMatchObject({ odometer: 10050, date: "2026-03-13", socPercent: 75, jobNumber: "J-7" });
    expect(updated.createdAt).toBe(saved.createdAt);

    const history = await app.odometer.history(vehicle.id);
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({ value: 10050, socPercent: 75, recordedAt: "2026-03-13T12:00:00.000Z" });
  });

  it("re-runs the odometer checks when the odometer is corrected", async () => {
    const { app, vehicle } = await setup();
    stored(await app.odometer.record(vehicle.id, { recordedAt: "2026-02-01T08:00:00Z", value: 9000 }));
    const saved = stored(await record(app, vehicle.id));

    const result = await app.serviceRecords.update(saved.id, { odometer: 5000 });
    expect(codes(result)).toEqual(["odometer_lower_than_previous"]);
    expect((await app.serviceRecords.get(saved.id)).odometer).toBe(10000);
  });

  it("clears optional fields with null and keeps notes exactly as written", async () => {
    const { app, vehicle } = await setup();
    const saved = stored(
      await record(app, vehicle.id, { jobNumber: "J-1", technician: "T", socPercent: 80, notes: " keep me " }),
    );
    const updated = stored(
      await app.serviceRecords.update(saved.id, { jobNumber: null, technician: null, socPercent: null }),
    );
    expect(updated).toMatchObject({ jobNumber: null, technician: null, socPercent: null, notes: " keep me " });
    expect(stored(await app.serviceRecords.update(saved.id, { notes: null })).notes).toBeNull();
  });

  it("rejects unknown fields and reports an unknown record", async () => {
    const { app, vehicle } = await setup();
    const saved = stored(await record(app, vehicle.id));
    await expect(app.serviceRecords.update(saved.id, { vehicleId: "x" } as never)).rejects.toBeInstanceOf(ValidationError);
    await expect(app.serviceRecords.update("nope", { provider: "X" })).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe("editing a visit and its readings together (edit-service-record-in-ui)", () => {
  const withReadings: Partial<ServiceRecordInput> = {
    jobNumber: "J-1042",
    cost: { amount: 120, currency: "LKR" },
    keyValues: [
      { key: "tread front left", value: "5.2", unit: "mm" },
      { key: "tread front right", value: "5.1", unit: "mm" },
    ],
  };

  it("changes a visit field and a reading in one go, and keeps the reading's previous value in its history", async () => {
    const { app, vehicle } = await setup();
    const saved = stored(await record(app, vehicle.id, withReadings));
    const [left, right] = saved.keyValues;

    app.setNow("2026-03-13T00:00:00.000Z");
    const result = await app.serviceRecords.edit(saved.id, {
      cost: { amount: 150, currency: "LKR" },
      readings: { update: [{ id: left!.id, value: "5.0" }] },
    });

    const edited = stored(result);
    expect(edited.costMinor).toBe(15000);
    expect(edited.keyValues.find((k) => k.id === left!.id)).toMatchObject({ valueText: "5.0", valueNumber: 5 });
    expect(edited.keyValues.find((k) => k.id === right!.id)?.valueText).toBe("5.1");
    const history = await app.serviceRecords.keyValues.history(left!.id);
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({ previousValueText: "5.2", newValueText: "5.0" });
  });

  it("adds a reading and removes another", async () => {
    const { app, vehicle } = await setup();
    const saved = stored(await record(app, vehicle.id, withReadings));
    const [left] = saved.keyValues;

    const edited = stored(
      await app.serviceRecords.edit(saved.id, {
        readings: { add: [{ key: "coolant level", value: "OK" }], remove: [left!.id] },
      }),
    );

    expect(edited.keyValues.map((k) => k.key).sort()).toEqual(["coolant level", "tread front right"]);
    await expect(app.serviceRecords.keyValues.history(left!.id)).rejects.toBeInstanceOf(NotFoundError);
  });

  it("asks for confirmation of a warning before changing anything, then applies the whole edit once confirmed", async () => {
    const { app, vehicle } = await setup();
    stored(await app.odometer.record(vehicle.id, { recordedAt: "2026-03-01T08:00:00Z", value: 20000 }));
    const saved = stored(await record(app, vehicle.id, { ...withReadings, odometer: 25000 }));
    const [left] = saved.keyValues;
    const edit = { odometer: 15000, readings: { update: [{ id: left!.id, value: "4.0" }] } };

    const asked = await app.serviceRecords.edit(saved.id, edit);
    expect(codes(asked)).toEqual(["odometer_lower_than_previous"]);
    const untouched = await app.serviceRecords.get(saved.id);
    expect(untouched.odometer).toBe(25000);
    expect(untouched.keyValues.find((k) => k.id === left!.id)?.valueText).toBe("5.2");
    expect(await app.serviceRecords.keyValues.history(left!.id)).toEqual([]);

    const confirmed = stored(await app.serviceRecords.edit(saved.id, edit, { confirm: true }));
    expect(confirmed.odometer).toBe(15000);
    expect(confirmed.confirmedDespiteWarning).toBe(true);
    expect(confirmed.keyValues.find((k) => k.id === left!.id)?.valueText).toBe("4.0");
  });

  it("leaves the visit and every reading unchanged when one reading change is refused part-way through", async () => {
    const { app, vehicle } = await setup();
    const saved = stored(await record(app, vehicle.id, withReadings));
    const [left] = saved.keyValues;

    await expect(
      app.serviceRecords.edit(saved.id, {
        cost: { amount: 999, currency: "LKR" },
        notes: "changed",
        readings: {
          add: [{ key: "coolant level", value: "OK" }],
          update: [{ id: left!.id, value: "9.9" }, { id: "no-such-reading", value: "1" }],
        },
      }),
    ).rejects.toBeInstanceOf(NotFoundError);

    const after = await app.serviceRecords.get(saved.id);
    expect(after.costMinor).toBe(12000);
    expect(after.notes).toBeNull();
    expect(after.keyValues.map((k) => [k.key, k.valueText])).toEqual([
      ["tread front left", "5.2"],
      ["tread front right", "5.1"],
    ]);
    expect(await app.serviceRecords.keyValues.history(left!.id)).toEqual([]);
  });

  it("refuses to touch another visit's readings, and changes nothing", async () => {
    const { app, vehicle } = await setup();
    const mine = stored(await record(app, vehicle.id, withReadings));
    const other = stored(await record(app, vehicle.id, { date: "2026-04-01", odometer: 11000, keyValues: [{ key: "tread front left", value: "6.0" }] }));
    const foreign = other.keyValues[0]!;

    await expect(app.serviceRecords.edit(mine.id, { notes: "x", readings: { update: [{ id: foreign.id, value: "1" }] } })).rejects.toBeInstanceOf(NotFoundError);
    await expect(app.serviceRecords.edit(mine.id, { readings: { remove: [foreign.id] } })).rejects.toBeInstanceOf(NotFoundError);

    expect((await app.serviceRecords.get(other.id)).keyValues[0]?.valueText).toBe("6.0");
    expect((await app.serviceRecords.get(mine.id)).notes).toBeNull();
  });

  it("does not flag a visit as a likely duplicate of itself", async () => {
    const { app, vehicle } = await setup();
    const saved = stored(await record(app, vehicle.id, { jobNumber: "J-1042" }));

    const result = await app.serviceRecords.edit(saved.id, { jobNumber: "J-1042", provider: "Station X", date: "2026-03-12" });

    expect(result.status).toBe("stored");
    expect(codes(result)).toEqual([]);
  });

  it("still warns when an edit makes the visit a likely duplicate of another", async () => {
    const { app, vehicle } = await setup();
    stored(await record(app, vehicle.id, { jobNumber: "J-1042" }));
    const second = stored(await record(app, vehicle.id, { date: "2026-04-01", odometer: 11000, jobNumber: "J-2000" }));

    const result = await app.serviceRecords.edit(second.id, { date: "2026-03-12", jobNumber: "J-1042" });

    expect(codes(result)).toContain("possible_duplicate_service");
  });

  it("makes the odometer history and the due items follow an edited visit", async () => {
    const { app, vehicle } = await setup();
    const saved = stored(await record(app, vehicle.id, { workTypes: [{ name: "service", nextDueOdometer: 20000 }] }));

    stored(await app.serviceRecords.edit(saved.id, { odometer: 10500, workTypes: [{ name: "service", nextDueOdometer: 25000 }] }));

    const history = await app.odometer.history(vehicle.id);
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({ value: 10500, origin: "service", originId: saved.id });
    const due = (await app.due.list(vehicle.id)).items.find((i) => i.workTypeName === "service");
    expect(due).toMatchObject({ nextDueOdometer: 25000, serviceRecordId: saved.id });
  });

  it("leaves attached documents, and the links from readings to them, as they are", async () => {
    const { app, vehicle } = await setup();
    const saved = stored(await record(app, vehicle.id, { keyValues: [{ key: "tread front left", value: "5.2" }] }));
    const attachment = await app.serviceRecords.attachments.add(saved.id, { fileName: "r.pdf", mediaType: "application/pdf", bytes: pdf("report") });
    const reading = saved.keyValues[0]!;
    await app.serviceRecords.keyValues.update(reading.id, { attachmentId: attachment.id });

    const edited = stored(
      await app.serviceRecords.edit(saved.id, { cost: { amount: 10, currency: "LKR" }, readings: { update: [{ id: reading.id, value: "5.0" }] } }),
    );

    expect(edited.attachments.map((a) => a.id)).toEqual([attachment.id]);
    expect(edited.keyValues[0]).toMatchObject({ valueText: "5.0", attachmentId: attachment.id });
  });

  it("adds no history entry and changes nothing when the edit has no real changes", async () => {
    const { app, vehicle } = await setup();
    const saved = stored(await record(app, vehicle.id, withReadings));
    const [left] = saved.keyValues;

    const empty = stored(await app.serviceRecords.edit(saved.id, {}));
    const same = stored(await app.serviceRecords.edit(saved.id, { readings: { update: [{ id: left!.id, value: "5.2", unit: "mm" }] } }));

    expect(empty.updatedAt).toBe(saved.updatedAt);
    expect(same.keyValues.map((k) => k.valueText)).toEqual(["5.2", "5.1"]);
    expect(await app.serviceRecords.keyValues.history(left!.id)).toEqual([]);
  });

  it("reports an unknown visit, even for an empty edit", async () => {
    const { app } = await setup();
    await expect(app.serviceRecords.edit("no-such-visit", {})).rejects.toBeInstanceOf(NotFoundError);
    await expect(app.serviceRecords.edit("no-such-visit", { notes: "x" })).rejects.toBeInstanceOf(NotFoundError);
  });

  it("names the field of an invalid value, plainly for visit fields and by position for readings, and saves nothing", async () => {
    const { app, vehicle } = await setup();
    const saved = stored(await record(app, vehicle.id, withReadings));
    const [left] = saved.keyValues;

    const visitIssues = await issuesOf(app.serviceRecords.edit(saved.id, { date: "not-a-date" }));
    expect(visitIssues.map((i) => i.field)).toEqual(["date"]);
    const readingIssues = await issuesOf(app.serviceRecords.edit(saved.id, { readings: { update: [{ id: left!.id, value: "" }] } }));
    expect(readingIssues[0]?.field).toBe("readings.update.0.value");
    expect((await app.serviceRecords.get(saved.id)).date).toBe("2026-03-12");
  });
});
