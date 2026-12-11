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

import { afterEach, describe, expect, it } from "vitest";
import type { Hono } from "hono";
import { createWebApp } from "../../src/adapters/web/index.js";
import type { App } from "../../src/app.js";
import { closeTestApps, registerVehicle, stored, testApp } from "../helpers.js";

afterEach(closeTestApps);

async function setup() {
  const app = await testApp();
  return { app, web: createWebApp(app) };
}

async function call(web: Hono, method: string, path: string, body?: unknown) {
  const response = await web.request(path, {
    method,
    ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { "content-type": "application/json" } }),
  });
  const text = await response.text();
  return { status: response.status, json: text ? (JSON.parse(text) as Record<string, any>) : null };
}

const vehicleInput = { name: "Family EV", make: "BYD", model: "Atto 3", year: 2024, powertrain: "EV", ratedCapacityKwh: 50 };

describe("vehicles over HTTP", () => {
  it("starts empty, registers a vehicle and lists it", async () => {
    const { web } = await setup();
    expect(await call(web, "GET", "/api/vehicles")).toEqual({ status: 200, json: [] });

    const created = await call(web, "POST", "/api/vehicles", vehicleInput);
    expect(created.status).toBe(201);
    expect(created.json).toMatchObject({ name: "Family EV", distanceUnit: "km", ratedCapacityWh: 50000, status: "active" });

    const list = await call(web, "GET", "/api/vehicles");
    expect(list.json).toHaveLength(1);
    expect((await call(web, "GET", `/api/vehicles/${created.json!["id"]}`)).json).toMatchObject({ name: "Family EV" });
  });

  it("answers a validation failure with 422 and the offending fields", async () => {
    const { web } = await setup();
    const response = await call(web, "POST", "/api/vehicles", { ...vehicleInput, name: "", powertrain: "PHEV" });
    expect(response.status).toBe(422);
    expect(response.json!["error"]).toBe("validation");
    expect(response.json!["issues"].map((i: { field: string }) => i.field).sort()).toEqual(["name", "powertrain"]);
  });

  it("answers malformed JSON with 422 rather than a server error", async () => {
    const { web } = await setup();
    const response = await web.request("/api/vehicles", { method: "POST", body: "{not json", headers: { "content-type": "application/json" } });
    expect(response.status).toBe(422);
    expect(((await response.json()) as { issues: Array<{ field: string }> }).issues[0]?.field).toBe("body");
  });

  it("answers an unknown vehicle and an unknown endpoint with 404 in JSON", async () => {
    const { web } = await setup();
    expect((await call(web, "GET", "/api/vehicles/nope")).status).toBe(404);
    const unknown = await call(web, "GET", "/api/nothing-here");
    expect(unknown).toMatchObject({ status: 404, json: { error: "not_found" } });
  });

  it("edits a vehicle and refuses to change a locked unit with 409", async () => {
    const { app, web } = await setup();
    const vehicle = await registerVehicle(app);
    expect((await call(web, "PATCH", `/api/vehicles/${vehicle.id}`, { year: 2023 })).json).toMatchObject({ year: 2023 });

    await app.odometer.record(vehicle.id, { recordedAt: "2026-03-01T08:00:00Z", value: 1000 });
    const refused = await call(web, "PATCH", `/api/vehicles/${vehicle.id}`, { distanceUnit: "mi" });
    expect(refused).toMatchObject({ status: 409, json: { error: "conflict" } });
  });
});

describe("weekly check over HTTP", () => {
  const entry = { recordedAt: "2026-03-14T08:00:00Z", odometer: 12430, socPercent: 80, voltage12V: 12.6, twelveVoltRestState: "at_rest", packVoltage: 380 };

  it("stores the reading and the measurements with 201", async () => {
    const { app, web } = await setup();
    const vehicle = await registerVehicle(app);
    const response = await call(web, "POST", `/api/vehicles/${vehicle.id}/weekly-check`, entry);

    expect(response.status).toBe(201);
    expect(response.json).toMatchObject({ status: "stored", value: { reading: { value: 12430, socPercent: 80 } } });
    expect(response.json!["value"].measurements).toHaveLength(2);
  });

  it("answers a warned entry with 409 needs_confirmation and stores nothing, then stores it when confirmed", async () => {
    const { app, web } = await setup();
    const vehicle = await registerVehicle(app);
    stored(await app.odometer.record(vehicle.id, { recordedAt: "2026-03-01T08:00:00Z", value: 20000 }));

    const warned = await call(web, "POST", `/api/vehicles/${vehicle.id}/weekly-check`, entry);
    expect(warned.status).toBe(409);
    expect(warned.json).toMatchObject({ status: "needs_confirmation" });
    expect(warned.json!["warnings"][0].code).toBe("odometer_lower_than_previous");
    expect((await call(web, "GET", `/api/vehicles/${vehicle.id}/odometer`)).json).toHaveLength(1);

    const confirmed = await call(web, "POST", `/api/vehicles/${vehicle.id}/weekly-check?confirm=true`, entry);
    expect(confirmed.status).toBe(201);
    expect((await call(web, "GET", `/api/vehicles/${vehicle.id}/odometer`)).json).toHaveLength(2);
  });

  it("answers invalid input with 422 and an unknown vehicle with 404", async () => {
    const { app, web } = await setup();
    const vehicle = await registerVehicle(app);
    expect((await call(web, "POST", `/api/vehicles/${vehicle.id}/weekly-check`, { ...entry, socPercent: 120 })).status).toBe(422);
    expect((await call(web, "POST", `/api/vehicles/nope/weekly-check`, entry)).status).toBe(404);
  });
});

describe("charging over HTTP", () => {
  const session = {
    startedAt: "2026-03-02T18:00:00Z",
    durationMinutes: 45,
    chargerEnergyKwh: 38.5,
    batteryEnergyKwh: 37.9,
    odometer: 12430,
    category: "public",
    chargingType: "DC",
    sourceName: "Network X",
  };

  it("records a session, lists it and suggests its source", async () => {
    const { app, web } = await setup();
    const vehicle = await registerVehicle(app);

    const created = await call(web, "POST", `/api/vehicles/${vehicle.id}/charging-sessions`, session);
    expect(created.status).toBe(201);
    expect(created.json!["value"]).toMatchObject({ chargerEnergyWh: 38500, odometer: 12430, sourceName: "Network X" });

    const list = await call(web, "GET", `/api/vehicles/${vehicle.id}/charging-sessions`);
    expect(list.json).toHaveLength(1);
    expect((await call(web, "GET", "/api/charging-sources/suggest?q=net")).json?.[0]?.name).toBe("Network X");
    expect((await call(web, "GET", "/api/charging-sources/suggest?q=zzz")).json).toEqual([]);
  });

  it("filters the list by query parameters", async () => {
    const { app, web } = await setup();
    const vehicle = await registerVehicle(app);
    await call(web, "POST", `/api/vehicles/${vehicle.id}/charging-sessions`, session);
    await call(web, "POST", `/api/vehicles/${vehicle.id}/charging-sessions`, {
      ...session,
      startedAt: "2026-03-09T18:00:00Z",
      odometer: 12700,
      category: "home",
      chargingType: "AC",
      sourceName: "Home wallbox",
    });

    expect((await call(web, "GET", `/api/vehicles/${vehicle.id}/charging-sessions?type=AC`)).json).toHaveLength(1);
    expect((await call(web, "GET", `/api/vehicles/${vehicle.id}/charging-sessions?source=Home%20wallbox`)).json).toHaveLength(1);
    expect((await call(web, "GET", `/api/vehicles/${vehicle.id}/charging-sessions?category=public`)).json).toHaveLength(1);
  });

  it("combines every warning into one 409 and stores nothing until confirmed", async () => {
    const { app, web } = await setup();
    const vehicle = await registerVehicle(app);
    const warned = await call(web, "POST", `/api/vehicles/${vehicle.id}/charging-sessions`, {
      ...session,
      startSocPercent: 80,
      endSocPercent: 25,
      batteryEnergyKwh: 42,
    });
    expect(warned.status).toBe(409);
    expect(warned.json!["warnings"].map((w: { code: string }) => w.code).sort()).toEqual([
      "battery_energy_above_charger",
      "soc_end_below_start",
    ]);
    expect((await call(web, "GET", `/api/vehicles/${vehicle.id}/charging-sessions`)).json).toEqual([]);
  });

  it("names the missing fields in a 422", async () => {
    const { app, web } = await setup();
    const vehicle = await registerVehicle(app);
    const response = await call(web, "POST", `/api/vehicles/${vehicle.id}/charging-sessions`, { startedAt: "2026-03-02T18:00:00Z", durationMinutes: 45 });
    expect(response.status).toBe(422);
    expect(response.json!["issues"].map((i: { field: string }) => i.field)).toContain("odometer");
  });
});

describe("home screen over HTTP", () => {
  async function seeded(app: App & { setNow(iso: string): void }) {
    const vehicle = await registerVehicle(app, { ratedCapacityKwh: 50 });
    app.setNow("2026-03-20T10:00:00.000Z");
    stored(
      await app.serviceRecords.record(vehicle.id, {
        date: "2026-01-10",
        odometer: 10000,
        provider: "Station X",
        workTypes: [{ name: "service", nextDueOdometer: 20000 }, { name: "wheel alignment", nextDueOdometer: 19000 }],
      }),
    );
    stored(await app.measurements.weeklyCheck(vehicle.id, { recordedAt: "2026-03-20T08:00:00Z", odometer: 19200, socPercent: 70 }));
    return vehicle;
  }

  it("returns the due list with its badge, the latest reading and recent charges in one request", async () => {
    const { app, web } = await setup();
    const vehicle = await seeded(app);
    const response = await call(web, "GET", `/api/vehicles/${vehicle.id}/home`);

    expect(response.status).toBe(200);
    const home = response.json!;
    expect(home["vehicle"].name).toBe("Family EV");
    expect(home["latestReading"]).toMatchObject({ value: 19200, socPercent: 70 });
    expect(home["due"].badge).toBe(2);
    expect(home["due"].items.map((i: { workTypeName: string; status: string }) => [i.workTypeName, i.status])).toEqual([
      ["wheel alignment", "overdue"],
      ["service", "due_soon"],
    ]);
    expect(home["recentSessions"]).toEqual([]);
    expect(home["snapshot"]).toMatchObject({ latestEfficiency: null, efficiencyWindows: 0, capacity: { capacityWh: 50000, source: "rated" } });
  });

  it("includes the efficiency and capacity snapshot once there are charges", async () => {
    const { app, web } = await setup();
    const vehicle = await registerVehicle(app, { ratedCapacityKwh: 50 });
    for (const [startedAt, odometer, start, end, battery, charger] of [
      ["2026-03-01T18:00:00Z", 12000, 25, 95, 35, 43.75],
      ["2026-03-04T18:00:00Z", 12250, 25, 85, 30, 37.5],
    ] as const) {
      stored(
        await app.charging.record(vehicle.id, {
          startedAt,
          durationMinutes: 45,
          odometer,
          category: "home",
          chargingType: "AC",
          startSocPercent: start,
          endSocPercent: end,
          batteryEnergyKwh: battery,
          chargerEnergyKwh: charger,
        }),
      );
    }
    const { json } = await call(web, "GET", `/api/vehicles/${vehicle.id}/home`);
    expect(json!["recentSessions"]).toHaveLength(2);
    expect(json!["recentSessions"][0].odometer).toBe(12250); // newest first
    expect(json!["snapshot"].latestEfficiency.batteryPer100).toBeCloseTo(14, 6);
    expect(json!["snapshot"].latestCapacityEstimate.capacityWh).toBeCloseTo(50000, 3);
    expect(json!["snapshot"].medianChargingEfficiency).toBeCloseTo(0.8, 6);
  });

  it("answers an unknown vehicle with 404", async () => {
    const { web } = await setup();
    expect((await call(web, "GET", "/api/vehicles/nope/home")).status).toBe(404);
  });
});

describe("service records over HTTP", () => {
  const visit = {
    date: "2026-03-12",
    odometer: 10000,
    provider: "BYD Colombo",
    workTypes: ["service", { name: "wheel alignment", nextDueOdometer: 15000 }],
    jobNumber: "J-1042",
    socPercent: 80,
    cost: { amount: 18500, currency: "LKR" },
    notes: "Wiper fluid topped up.",
    keyValues: [
      { key: "12V battery voltage", value: "12.6", unit: "V" },
      { key: "front left camber", value: "-0.8", unit: "deg", group: "wheel alignment", phase: "before" },
      { key: "coolant level", value: "OK" },
    ],
  };

  it("records a visit with work types, next-due values and details, then lists and fetches it", async () => {
    const { app, web } = await setup();
    const vehicle = await registerVehicle(app);

    const created = await call(web, "POST", `/api/vehicles/${vehicle.id}/service-records`, visit);
    expect(created.status).toBe(201);
    const record = created.json!["value"];
    expect(record).toMatchObject({ provider: "BYD Colombo", odometer: 10000, jobNumber: "J-1042", costMinor: 1850000, notes: "Wiper fluid topped up." });
    expect(record.workTypes.map((w: { name: string }) => w.name)).toEqual(["service", "wheel alignment"]);
    expect(record.keyValues).toHaveLength(3);

    expect((await call(web, "GET", `/api/vehicles/${vehicle.id}/service-records`)).json).toHaveLength(1);
    expect((await call(web, "GET", `/api/service-records/${record.id}`)).json).toMatchObject({ id: record.id });

    const home = (await call(web, "GET", `/api/vehicles/${vehicle.id}/home`)).json!;
    expect(home["due"].items.map((i: { workTypeName: string }) => i.workTypeName)).toEqual(["wheel alignment"]);
  });

  it("holds a doubtful visit for confirmation and names missing fields in a 422", async () => {
    const { app, web } = await setup();
    const vehicle = await registerVehicle(app);
    stored(await app.odometer.record(vehicle.id, { recordedAt: "2026-03-01T08:00:00Z", value: 20000 }));

    const warned = await call(web, "POST", `/api/vehicles/${vehicle.id}/service-records`, visit);
    expect(warned).toMatchObject({ status: 409, json: { status: "needs_confirmation" } });
    expect((await call(web, "GET", `/api/vehicles/${vehicle.id}/service-records`)).json).toEqual([]);
    expect((await call(web, "POST", `/api/vehicles/${vehicle.id}/service-records?confirm=true`, visit)).status).toBe(201);

    const invalid = await call(web, "POST", `/api/vehicles/${vehicle.id}/service-records`, { date: "2026-04-01" });
    expect(invalid.status).toBe(422);
    expect(invalid.json!["issues"].map((i: { field: string }) => i.field).sort()).toEqual(["odometer", "provider", "workTypes"]);
  });

  it("saves an edit of a visit and its readings together with a 200", async () => {
    const { app, web } = await setup();
    const vehicle = await registerVehicle(app);
    const created = (await call(web, "POST", `/api/vehicles/${vehicle.id}/service-records`, visit)).json!["value"];
    const coolant = created.keyValues.find((k: { key: string }) => k.key === "coolant level");

    const edited = await call(web, "PATCH", `/api/service-records/${created.id}`, {
      cost: { amount: 20000, currency: "LKR" },
      readings: { update: [{ id: coolant.id, value: "Low" }], add: [{ key: "tread front left", value: "5.0", unit: "mm" }] },
    });

    expect(edited.status).toBe(200);
    expect(edited.json).toMatchObject({ status: "stored", value: { id: created.id, costMinor: 2000000 } });
    const fetched = (await call(web, "GET", `/api/service-records/${created.id}`)).json!;
    expect(fetched["costMinor"]).toBe(2000000);
    expect(fetched["keyValues"].find((k: { key: string }) => k.key === "coolant level").valueText).toBe("Low");
    expect(fetched["keyValues"]).toHaveLength(4);
  });

  it("holds a doubtful edit for confirmation with a 409 and changes nothing, then saves it with ?confirm=true", async () => {
    const { app, web } = await setup();
    const vehicle = await registerVehicle(app);
    stored(await app.odometer.record(vehicle.id, { recordedAt: "2026-03-01T08:00:00Z", value: 20000 }));
    const created = (await call(web, "POST", `/api/vehicles/${vehicle.id}/service-records`, { ...visit, odometer: 20500, workTypes: ["service"] })).json!["value"];

    const held = await call(web, "PATCH", `/api/service-records/${created.id}`, { odometer: 15000, notes: "changed" });
    expect(held).toMatchObject({ status: 409, json: { status: "needs_confirmation" } });
    expect(held.json!["warnings"].map((w: { code: string }) => w.code)).toEqual(["odometer_lower_than_previous"]);
    const untouched = (await call(web, "GET", `/api/service-records/${created.id}`)).json!;
    expect(untouched["odometer"]).toBe(20500);
    expect(untouched["notes"]).toBe("Wiper fluid topped up.");

    const saved = await call(web, "PATCH", `/api/service-records/${created.id}?confirm=true`, { odometer: 15000, notes: "changed" });
    expect(saved.status).toBe(200);
    expect(saved.json).toMatchObject({ status: "stored", value: { odometer: 15000, notes: "changed" } });
  });

  it("names the invalid fields of an edit in a 422 and reports an unknown visit with a 404", async () => {
    const { app, web } = await setup();
    const vehicle = await registerVehicle(app);
    const created = (await call(web, "POST", `/api/vehicles/${vehicle.id}/service-records`, visit)).json!["value"];

    const invalid = await call(web, "PATCH", `/api/service-records/${created.id}`, { date: "not-a-date", odometer: -5 });
    expect(invalid.status).toBe(422);
    expect(invalid.json!["issues"].map((i: { field: string }) => i.field).sort()).toEqual(["date", "odometer"]);
    expect((await call(web, "GET", `/api/service-records/${created.id}`)).json!["date"]).toBe("2026-03-12");

    expect((await call(web, "PATCH", "/api/service-records/no-such-visit", { notes: "x" })).status).toBe(404);
  });

  it("offers providers, keys and work types as suggestions", async () => {
    const { app, web } = await setup();
    const vehicle = await registerVehicle(app);
    await call(web, "POST", `/api/vehicles/${vehicle.id}/service-records`, visit);

    const all = (await call(web, "GET", "/api/service-suggestions?q=")).json!;
    expect(all["providers"]).toEqual(["BYD Colombo"]);
    expect(all["keys"]).toEqual(expect.arrayContaining(["12V battery voltage", "coolant level"]));
    expect(all["workTypes"]).toEqual(expect.arrayContaining(["service", "wheel alignment", "repair", "inspection"]));
    expect((await call(web, "GET", "/api/service-suggestions?q=cool")).json!["keys"]).toEqual(["coolant level"]);
  });
});

describe("attachments over HTTP", () => {
  const pdf = new TextEncoder().encode("%PDF-1.4\ngarage report\n%%EOF");

  async function withRecord() {
    const { app, web } = await setup();
    const vehicle = await registerVehicle(app);
    const created = await call(web, "POST", `/api/vehicles/${vehicle.id}/service-records`, {
      date: "2026-03-12",
      odometer: 10000,
      provider: "BYD Colombo",
      workTypes: ["service"],
    });
    return { app, web, record: created.json!["value"] as { id: string } };
  }

  async function upload(web: Hono, recordId: string, bytes: Uint8Array, type: string, filename = "report.pdf", extra: Record<string, string> = {}) {
    const response = await web.request(`/api/service-records/${recordId}/attachments?filename=${encodeURIComponent(filename)}`, {
      method: "POST",
      body: Buffer.from(bytes),
      headers: { "content-type": type, ...extra },
    });
    const text = await response.text();
    return { status: response.status, json: text ? (JSON.parse(text) as Record<string, any>) : null };
  }

  it("stores an uploaded file and returns exactly the same bytes with safe headers", async () => {
    const { web, record } = await withRecord();
    const saved = await upload(web, record.id, pdf, "application/pdf");

    expect(saved.status).toBe(201);
    expect(saved.json).toMatchObject({ originalName: "report.pdf", mediaType: "application/pdf", sizeBytes: pdf.length, serviceRecordId: record.id });

    const download = await web.request(`/api/attachments/${saved.json!["id"]}`);
    expect(download.status).toBe(200);
    expect(download.headers.get("content-type")).toBe("application/pdf");
    expect(download.headers.get("x-content-type-options")).toBe("nosniff");
    expect(download.headers.get("content-security-policy")).toBe("sandbox");
    expect(download.headers.get("content-disposition")).toContain("report.pdf");
    expect(Buffer.from(await download.arrayBuffer()).equals(Buffer.from(pdf))).toBe(true);

    expect(((await call(web, "GET", `/api/service-records/${record.id}`)).json!["attachments"] as unknown[]).length).toBe(1);
  });

  it("keeps a file name with spaces and non-ASCII characters intact", async () => {
    const { web, record } = await withRecord();
    const saved = await upload(web, record.id, pdf, "application/pdf", "සේවා වාර්තාව 2026.pdf");
    expect(saved.json!["originalName"]).toBe("සේවා වාර්තාව 2026.pdf");
    const download = await web.request(`/api/attachments/${saved.json!["id"]}`);
    expect(decodeURIComponent(download.headers.get("content-disposition")!.split("''")[1]!)).toBe("සේවා වාර්තාව 2026.pdf");
  });

  it("refuses an unsupported file, a mislabelled file, an oversize declaration and an unknown record", async () => {
    const { web, record } = await withRecord();
    const text = await upload(web, record.id, new TextEncoder().encode("hello"), "text/plain", "notes.txt");
    expect(text.status).toBe(422);
    expect(text.json!["issues"][0].message).toMatch(/unsupported file type/);

    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
    expect((await upload(web, record.id, png, "application/pdf", "x.pdf")).status).toBe(422);

    const huge = await upload(web, record.id, pdf, "application/pdf", "big.pdf", { "content-length": String(30 * 1024 * 1024) });
    expect(huge.status).toBe(413);

    expect((await upload(web, "nope", pdf, "application/pdf")).status).toBe(404);
    expect((await web.request("/api/attachments/nope")).status).toBe(404);
  });

  it("deletes a record only once the attachments' fate is chosen", async () => {
    const { web, record } = await withRecord();
    await upload(web, record.id, pdf, "application/pdf");

    expect((await web.request(`/api/service-records/${record.id}`, { method: "DELETE" })).status).toBe(422);
    expect((await call(web, "GET", `/api/service-records/${record.id}`)).status).toBe(200);
    expect((await web.request(`/api/service-records/${record.id}?attachments=delete`, { method: "DELETE" })).status).toBe(204);
    expect((await call(web, "GET", `/api/service-records/${record.id}`)).status).toBe(404);
  });
});

describe("settings over HTTP", () => {
  it("lists every setting with its default, saves a changed value and resets it", async () => {
    const { web } = await setup();
    const list = (await call(web, "GET", "/api/settings")).json as unknown as Array<Record<string, any>>;
    expect(list.length).toBeGreaterThanOrEqual(14);
    expect(list.find((s) => s["key"] === "dueSoonDays")).toMatchObject({ default: 30, value: 30 });

    expect(await call(web, "PATCH", "/api/settings/dueSoonDays", { value: 45 })).toMatchObject({ status: 200, json: { value: 45 } });
    expect(((await call(web, "GET", "/api/settings")).json as unknown as Array<Record<string, any>>).find((s) => s["key"] === "dueSoonDays")!["value"]).toBe(45);
    expect((await call(web, "POST", "/api/settings/dueSoonDays/reset")).json).toMatchObject({ value: 30 });
  });

  it("refuses an invalid value with its reason and keeps the old one", async () => {
    const { web } = await setup();
    const bad = await call(web, "PATCH", "/api/settings/dueSoonDays", { value: -5 });
    expect(bad.status).toBe(422);
    expect(bad.json!["issues"][0].field).toBe("value");
    expect((await call(web, "PATCH", "/api/settings/dueSoonDays", { value: "" })).status).toBe(422);
    expect((await call(web, "PATCH", "/api/settings/nope", { value: 1 })).status).toBe(422);
    expect(((await call(web, "GET", "/api/settings")).json as unknown as Array<Record<string, any>>).find((s) => s["key"] === "dueSoonDays")!["value"]).toBe(30);
  });
});

describe("metric charts over HTTP", () => {
  it("lists metrics with point counts and returns a metric's history with its limits", async () => {
    const { app, web } = await setup();
    const vehicle = await registerVehicle(app);
    await call(web, "POST", `/api/vehicles/${vehicle.id}/weekly-check`, { recordedAt: "2026-03-01T08:00:00Z", odometer: 1000, voltage12V: 12.6, twelveVoltRestState: "at_rest" });
    await call(web, "POST", `/api/vehicles/${vehicle.id}/weekly-check`, { recordedAt: "2026-03-08T08:00:00Z", odometer: 1200, voltage12V: 12.4, twelveVoltRestState: "at_rest" });

    const list = (await call(web, "GET", `/api/vehicles/${vehicle.id}/metrics`)).json as unknown as Array<Record<string, any>>;
    const twelve = list.find((m) => m["metric"].name === "12V battery voltage")!;
    expect(twelve).toMatchObject({ unit: "V", computed: false, pointCount: 2 });

    const history = (await call(web, "GET", `/api/vehicles/${vehicle.id}/metrics/${encodeURIComponent("12V battery voltage")}/history`)).json!;
    expect(history["points"].map((p: { value: number }) => p.value)).toEqual([12.6, 12.4]);
    expect(history["points"][0]).toMatchObject({ odometer: 1000, restState: "at_rest" });
    expect((await call(web, "GET", `/api/vehicles/${vehicle.id}/metrics/${encodeURIComponent("12V battery voltage")}/history?from=2026-03-05T00:00:00Z`)).json!["points"]).toHaveLength(1);
    expect((await call(web, "GET", `/api/vehicles/${vehicle.id}/metrics/nope/history`)).status).toBe(404);
  });
});

describe("dashboard over HTTP", () => {
  it("summarises every vehicle with its latest odometer and battery level, and what needs attention", async () => {
    const { app, web } = await setup();
    expect((await call(web, "GET", "/api/dashboard")).json).toEqual([]);

    const vehicle = await registerVehicle(app);
    await call(web, "POST", `/api/vehicles/${vehicle.id}/weekly-check`, { recordedAt: "2026-03-01T08:00:00Z", odometer: 1000, socPercent: 70 });
    await call(web, "POST", `/api/vehicles/${vehicle.id}/weekly-check`, { recordedAt: "2026-03-08T08:00:00Z", odometer: 1200 });
    await call(web, "POST", `/api/vehicles/${vehicle.id}/service-records`, {
      date: "2026-03-09", odometer: 1250, provider: "BYD Colombo", workTypes: [{ name: "service", nextDueOdometer: 1500 }],
    });

    const cards = (await call(web, "GET", "/api/dashboard")).json as unknown as Array<Record<string, any>>;
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({ latestReading: { value: 1250 }, latestSoc: { percent: 70 }, nextDue: { workTypeName: "service" } });
    expect(cards[0]!["dueBadge"]).toBeGreaterThanOrEqual(0);
  });
});

describe("agent access over HTTP", () => {
  it("shows no token at first, issues one once, and changes the level", async () => {
    const { web } = await setup();
    expect((await call(web, "GET", "/api/agent")).json).toEqual({ hasToken: false, level: "read_only", tokenCreatedAt: null });
    expect((await call(web, "PATCH", "/api/agent/level", { level: "write" })).status).toBe(422);

    const issued = await call(web, "POST", "/api/agent/token");
    expect(issued.status).toBe(201);
    expect(issued.json!["token"]).toMatch(/^evl_/);
    const status = (await call(web, "GET", "/api/agent")).json!;
    expect(status).toMatchObject({ hasToken: true, level: "read_only" });
    expect(JSON.stringify(status)).not.toContain(issued.json!["token"]);

    expect((await call(web, "PATCH", "/api/agent/level", { level: "full" })).json).toMatchObject({ level: "full" });
    expect((await call(web, "PATCH", "/api/agent/level", { level: "root" })).status).toBe(422);
    expect((await call(web, "GET", "/api/agent/audit")).json).toEqual({ entries: [] });
  });
});

describe("data portability over HTTP", () => {
  async function bytes(response: Response) {
    return new Uint8Array(await response.arrayBuffer());
  }

  it("downloads an export, checks an import without storing it, and imports it into a fresh installation", async () => {
    const { app, web } = await setup();
    const vehicle = await registerVehicle(app);
    await call(web, "POST", `/api/vehicles/${vehicle.id}/weekly-check`, { recordedAt: "2026-03-01T08:00:00Z", odometer: 1000, socPercent: 70 });

    const download = await web.request("/api/export");
    expect(download.status).toBe(200);
    expect(download.headers.get("content-type")).toBe("application/zip");
    expect(download.headers.get("content-disposition")).toMatch(/attachment; filename="vehicle-logbook-export-\d{4}-\d{2}-\d{2}\.zip"/);
    const zip = await bytes(download);

    const fresh = await setup();
    const post = (query: string, body: Uint8Array) => fresh.web.request(`/api/import${query}`, { method: "POST", body: Buffer.from(body), headers: { "content-type": "application/zip" } });
    const dry = await post("?dryRun=true", zip);
    expect((await dry.json()) as Record<string, unknown>).toMatchObject({ clean: true, problems: [] });
    expect(await fresh.app.vehicles.list()).toHaveLength(0);

    const done = (await (await post("", zip)).json()) as Record<string, any>;
    expect(done).toMatchObject({ stored: true, mode: "reject", imported: { records: expect.any(Number) } });
    expect(await fresh.app.vehicles.list()).toHaveLength(1);
  });

  it("answers a file that is not an export with a 422 and a reason", async () => {
    const { web } = await setup();
    const response = await web.request("/api/import", { method: "POST", body: Buffer.from("nope"), headers: { "content-type": "application/zip" } });
    expect(response.status).toBe(422);
    expect(((await response.json()) as Record<string, string>)["message"]).toMatch(/not a readable zip/);
  });

  it("serves the spreadsheet zip, the integrity report and the backup list", async () => {
    const { web } = await setup();
    expect((await web.request("/api/export/csv")).headers.get("content-disposition")).toMatch(/spreadsheets/);
    expect((await call(web, "GET", "/api/integrity")).json).toMatchObject({ ok: true, problems: [] });
    expect((await call(web, "GET", "/api/backups")).json).toMatchObject({ backups: [], folder: null });
    expect((await call(web, "POST", "/api/backups")).status).toBe(422); // an in-memory installation cannot be backed up
  });

  it("deletes a vehicle permanently only with its exact name", async () => {
    const { app, web } = await setup();
    const vehicle = await registerVehicle(app);
    const wrong = await call(web, "POST", `/api/vehicles/${vehicle.id}/delete-permanently`, { confirmName: "nope" });
    expect(wrong.status).toBe(422);
    expect(await app.vehicles.list()).toHaveLength(1);
    const done = await call(web, "POST", `/api/vehicles/${vehicle.id}/delete-permanently`, { confirmName: vehicle.name });
    expect(done.json).toMatchObject({ vehicle: vehicle.name });
    expect(await app.vehicles.list()).toHaveLength(0);
  });

  it("will not schedule a restore without confirmation", async () => {
    const { web } = await setup();
    expect((await call(web, "POST", "/api/backups/backup-x/restore", {})).status).toBe(422);
  });
});

describe("insights over HTTP", () => {
  it("returns every analysis for a range, and refuses a backwards or malformed range", async () => {
    const { app, web } = await setup();
    const vehicle = await registerVehicle(app);
    for (let i = 0; i < 3; i++) {
      await call(web, "POST", `/api/vehicles/${vehicle.id}/charging-sessions`, {
        startedAt: `2026-03-0${i + 1}T18:00:00Z`, durationMinutes: 60, chargerEnergyKwh: 20, batteryEnergyKwh: 18, odometer: 1000 + i * 200,
        category: "home", chargingType: "AC", startSocPercent: 30, endSocPercent: 80, cost: { amount: 600, currency: "LKR" },
      });
    }
    const response = await call(web, "GET", `/api/vehicles/${vehicle.id}/insights?from=2026-03-01&to=2026-03-31`);
    expect(response.status).toBe(200);
    expect(response.json).toMatchObject({
      range: { from: "2026-03-01", to: "2026-03-31" },
      chargingCosts: { sessions: 3, sessionsWithCost: 3 },
      chargingEfficiency: { ac: expect.any(Array), dc: [] },
      runningCost: { includes: ["charging", "maintenance"] },
      monthly: { rows: [expect.objectContaining({ month: "2026-03" })] },
    });
    expect(response.json!["capacity"].kind).toBe("estimate");
    expect(response.json!["chargingPower"].ac).toHaveLength(3);
    expect((await call(web, "GET", `/api/vehicles/${vehicle.id}/insights?from=2026-04-01&to=2026-03-01`)).status).toBe(422);
    expect((await call(web, "GET", `/api/vehicles/${vehicle.id}/insights?from=soon`)).status).toBe(422);
    expect((await call(web, "GET", "/api/vehicles/nope/insights")).status).toBe(404);
  });
});

describe("charges from battery levels over HTTP", () => {
  it("stores a charge without the battery energy, and the home data offers the per-1% indicator instead of a capacity", async () => {
    const { app, web } = await setup();
    const vehicle = await registerVehicle(app, { ratedCapacityKwh: 60.5 });
    for (let i = 0; i < 3; i++) {
      const created = await call(web, "POST", `/api/vehicles/${vehicle.id}/charging-sessions`, {
        startedAt: `2026-03-0${i + 1}T18:00:00Z`, durationMinutes: 90, chargerEnergyKwh: 33 + i, odometer: 1000 + i * 250,
        category: "home", chargingType: "AC", startSocPercent: 30, endSocPercent: 80,
      });
      expect(created.status).toBe(201);
      expect(created.json!["value"]).toMatchObject({ batteryEnergyBasis: "from_battery_level", batteryEnergyWh: 30250 });
    }
    const home = (await call(web, "GET", `/api/vehicles/${vehicle.id}/home`)).json!;
    expect(home["snapshot"]).toMatchObject({ latestCapacityEstimate: null, medianChargingEfficiency: null, chargerEnergyPerPointCount: 3, latestChargerEnergyPerPoint: { chargingType: "AC" } });
    expect(home["snapshot"].latestChargerEnergyPerPoint.kwhPerPoint).toBeCloseTo(35 / 50, 3);
    const insights = (await call(web, "GET", `/api/vehicles/${vehicle.id}/insights?from=2026-03-01&to=2026-03-31`)).json!;
    expect(insights["chargerEnergyPerPoint"]).toHaveLength(3);
    expect(insights["chargingEfficiency"]).toEqual({ ac: [], dc: [] });
  });

  it("answers a charge that cannot be worked out with the fields to fix", async () => {
    const { app, web } = await setup();
    const vehicle = await registerVehicle(app); // no rated capacity
    const refused = await call(web, "POST", `/api/vehicles/${vehicle.id}/charging-sessions`, {
      startedAt: "2026-03-01T18:00:00Z", durationMinutes: 90, chargerEnergyKwh: 30, odometer: 1000, category: "home", chargingType: "AC", startSocPercent: 30, endSocPercent: 80,
    });
    expect(refused.status).toBe(422);
    expect(refused.json!["issues"][0]).toMatchObject({ field: "batteryEnergyKwh", message: expect.stringMatching(/rated capacity/) });
  });
});

describe("editing a charge over HTTP", () => {
  const measured = {
    startedAt: "2026-03-02T18:00:00Z", durationMinutes: 45, chargerEnergyKwh: 38.5, batteryEnergyKwh: 37.9, odometer: 12430,
    category: "public", chargingType: "DC", sourceName: "Network X", cost: { amount: 4200, currency: "LKR" },
  };
  // A car that shows only the battery percentage: its battery energy is worked out from the levels (60.5 kWh x the change).
  const levelsOnly = {
    startedAt: "2026-03-02T18:00:00Z", durationMinutes: 90, chargerEnergyKwh: 45, odometer: 12430, category: "home", chargingType: "AC",
    startSocPercent: 30, endSocPercent: 80,
  };
  const log = async (web: Hono, vehicleId: string, body: object) => (await call(web, "POST", `/api/vehicles/${vehicleId}/charging-sessions`, body)).json!["value"];

  it("fetches one charge, and answers an unknown one with a 404", async () => {
    const { app, web } = await setup();
    const vehicle = await registerVehicle(app);
    const created = await log(web, vehicle.id, measured);

    const fetched = await call(web, "GET", `/api/charging-sessions/${created.id}`);
    expect(fetched.status).toBe(200);
    expect(fetched.json).toMatchObject({ id: created.id, vehicleId: vehicle.id, odometer: 12430, costMinor: 420000, chargingType: "DC", sourceName: "Network X" });
    expect((await call(web, "GET", "/api/charging-sessions/no-such-charge")).status).toBe(404);
  });

  it("saves an edit with a 200 and leaves every other value as it was", async () => {
    const { app, web } = await setup();
    const vehicle = await registerVehicle(app);
    const created = await log(web, vehicle.id, measured);

    const edited = await call(web, "PATCH", `/api/charging-sessions/${created.id}`, { cost: { amount: 5000, currency: "LKR" } });

    expect(edited.status).toBe(200);
    expect(edited.json).toMatchObject({ status: "stored", value: { id: created.id, costMinor: 500000 } });
    const after = (await call(web, "GET", `/api/charging-sessions/${created.id}`)).json!;
    expect(after).toMatchObject({ costMinor: 500000, odometer: 12430, chargerEnergyWh: 38500, batteryEnergyWh: 37900, batteryEnergyBasis: "measured", sourceName: "Network X" });
    expect((await call(web, "GET", `/api/vehicles/${vehicle.id}/charging-sessions`)).json).toHaveLength(1);
  });

  it("clears an optional value with null", async () => {
    const { app, web } = await setup();
    const vehicle = await registerVehicle(app);
    const created = await log(web, vehicle.id, measured);

    const edited = await call(web, "PATCH", `/api/charging-sessions/${created.id}`, { cost: null, sourceName: null });

    expect(edited.status).toBe(200);
    expect(edited.json!["value"]).toMatchObject({ costMinor: null, currency: null, sourceName: null });
  });

  it("holds a doubtful edit for confirmation with a 409 and changes nothing, then saves it with ?confirm=true", async () => {
    const { app, web } = await setup();
    const vehicle = await registerVehicle(app);
    stored(await app.odometer.record(vehicle.id, { recordedAt: "2026-03-01T08:00:00Z", value: 12000 }));
    const created = await log(web, vehicle.id, measured);

    const held = await call(web, "PATCH", `/api/charging-sessions/${created.id}`, { odometer: 9000, durationMinutes: 50 });
    expect(held).toMatchObject({ status: 409, json: { status: "needs_confirmation" } });
    expect(held.json!["warnings"].map((w: { code: string }) => w.code)).toEqual(["odometer_lower_than_previous"]);
    const untouched = (await call(web, "GET", `/api/charging-sessions/${created.id}`)).json!;
    expect(untouched).toMatchObject({ odometer: 12430, durationMinutes: 45 });

    const saved = await call(web, "PATCH", `/api/charging-sessions/${created.id}?confirm=true`, { odometer: 9000, durationMinutes: 50 });
    expect(saved.status).toBe(200);
    expect(saved.json).toMatchObject({ status: "stored", value: { odometer: 9000, durationMinutes: 50 } });
  });

  it("names the invalid fields in a 422, changes nothing, and answers an unknown charge with a 404", async () => {
    const { app, web } = await setup();
    const vehicle = await registerVehicle(app);
    const created = await log(web, vehicle.id, measured);

    const invalid = await call(web, "PATCH", `/api/charging-sessions/${created.id}`, { startSocPercent: 20, endSocPercent: 150 });
    expect(invalid.status).toBe(422);
    expect(invalid.json!["issues"].map((i: { field: string }) => i.field)).toContain("endSocPercent");
    expect((await call(web, "GET", `/api/charging-sessions/${created.id}`)).json).toMatchObject({ startSocPercent: null, endSocPercent: null });

    expect((await call(web, "PATCH", "/api/charging-sessions/no-such-charge", { durationMinutes: 10 })).status).toBe(404);
  });

  it("keeps a worked-out charge worked out when another value is edited", async () => {
    const { app, web } = await setup();
    const vehicle = await registerVehicle(app, { ratedCapacityKwh: 60.5 });
    const created = await log(web, vehicle.id, levelsOnly);
    expect(created).toMatchObject({ batteryEnergyBasis: "from_battery_level", batteryEnergyWh: 30250 });

    const edited = await call(web, "PATCH", `/api/charging-sessions/${created.id}`, { cost: { amount: 900, currency: "LKR" }, odometer: 12440 });

    expect(edited.json!["value"]).toMatchObject({ batteryEnergyBasis: "from_battery_level", batteryEnergyWh: 30250, costMinor: 90000, odometer: 12440 });
  });

  it("works the energy out again when an end level changes, and records a typed energy as measured", async () => {
    const { app, web } = await setup();
    const vehicle = await registerVehicle(app, { ratedCapacityKwh: 60.5 });
    const created = await log(web, vehicle.id, levelsOnly);

    const levelChanged = await call(web, "PATCH", `/api/charging-sessions/${created.id}`, { endSocPercent: 90 });
    expect(levelChanged.json!["value"]).toMatchObject({ batteryEnergyBasis: "from_battery_level", batteryEnergyWh: 36300 });

    const typed = await call(web, "PATCH", `/api/charging-sessions/${created.id}`, { batteryEnergyKwh: 29.5 });
    expect(typed.json!["value"]).toMatchObject({ batteryEnergyBasis: "measured", batteryEnergyWh: 29500 });
  });

  it("works a measured energy out from the levels when it is cleared with null, or says what is missing", async () => {
    const { app, web } = await setup();
    const vehicle = await registerVehicle(app, { ratedCapacityKwh: 60.5 });
    const withLevels = await log(web, vehicle.id, { ...levelsOnly, batteryEnergyKwh: 29.5 });
    expect(withLevels).toMatchObject({ batteryEnergyBasis: "measured" });

    const cleared = await call(web, "PATCH", `/api/charging-sessions/${withLevels.id}`, { batteryEnergyKwh: null });
    expect(cleared.json!["value"]).toMatchObject({ batteryEnergyBasis: "from_battery_level", batteryEnergyWh: 30250 });

    const noLevels = await log(web, vehicle.id, { ...measured, startedAt: "2026-03-05T18:00:00Z", odometer: 12800 });
    const refused = await call(web, "PATCH", `/api/charging-sessions/${noLevels.id}`, { batteryEnergyKwh: null });
    expect(refused.status).toBe(422);
    expect(refused.json!["issues"].map((i: { field: string }) => i.field)).toEqual(expect.arrayContaining(["startSocPercent", "endSocPercent"]));
    expect((await call(web, "GET", `/api/charging-sessions/${noLevels.id}`)).json).toMatchObject({ batteryEnergyBasis: "measured", batteryEnergyWh: 37900 });
  });
});

describe("health over HTTP", () => {
  it("answers ok after reading the database, and says nothing about the data", async () => {
    const { web } = await setup();
    const response = await call(web, "GET", "/api/health");
    expect(response).toEqual({ status: 200, json: { status: "ok" } });
  });
});

describe("the battery level shown after a charge", () => {
  const charge = {
    startedAt: "2026-03-02T18:00:00Z", durationMinutes: 90, chargerEnergyKwh: 45, odometer: 1100, category: "home", chargingType: "AC",
    startSocPercent: 30, endSocPercent: 80,
  };

  it("shows a charge's level on Home and the cards when it ended after the last check, and follows an edit", async () => {
    const { app, web } = await setup();
    const vehicle = await registerVehicle(app, { ratedCapacityKwh: 60.5 });
    await call(web, "POST", `/api/vehicles/${vehicle.id}/weekly-check`, { recordedAt: "2026-03-01T08:00:00Z", odometer: 1000, socPercent: 56 });
    const home = async () => (await call(web, "GET", `/api/vehicles/${vehicle.id}/home`)).json!["latestSoc"];
    const card = async () => ((await call(web, "GET", "/api/dashboard")).json as unknown as Array<Record<string, any>>)[0]!["latestSoc"];
    expect(await home()).toMatchObject({ percent: 56, source: "reading" });

    const created = (await call(web, "POST", `/api/vehicles/${vehicle.id}/charging-sessions`, charge)).json!["value"];
    expect(await home()).toEqual({ percent: 80, recordedAt: "2026-03-02T19:30:00.000Z", source: "charging_session" });
    expect(await card()).toMatchObject({ percent: 80, source: "charging_session" });

    await call(web, "PATCH", `/api/charging-sessions/${created.id}`, { endSocPercent: 75 });
    expect(await home()).toMatchObject({ percent: 75 });

    await call(web, "POST", `/api/vehicles/${vehicle.id}/weekly-check`, { recordedAt: "2026-03-03T08:00:00Z", odometer: 1150, socPercent: 71 });
    expect(await home()).toMatchObject({ percent: 71, source: "reading" });
  });
});
