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
import {
  ConflictError,
  NotFoundError,
  OriginOwnedError,
  RecordsClosedError,
  ValidationError,
  type KeyValueInput,
  type MetricPoint,
  type ServiceRecordInput,
} from "../../src/core/index.js";
import type { App } from "../../src/app.js";
import { closeTestApps, registerVehicle, stored, testApp } from "../helpers.js";

afterEach(closeTestApps);

async function setup() {
  const app = await testApp();
  const vehicle = await registerVehicle(app);
  return { app, vehicle };
}

let visitCounter = 0;
/** A visit on its own date and odometer so visits never look like duplicates of each other. */
function visit(
  app: App,
  vehicleId: string,
  keyValues: KeyValueInput[],
  overrides: Partial<ServiceRecordInput> = {},
) {
  visitCounter += 1;
  // Ten days and a thousand units apart, so successive visits are plausible and never duplicates.
  const date = new Date(Date.UTC(2025, 0, 1) + visitCounter * 10 * 86_400_000).toISOString().slice(0, 10);
  return app.serviceRecords.record(vehicleId, {
    date,
    odometer: 1000 * visitCounter,
    provider: "Station X",
    workTypes: ["service"],
    keyValues,
    ...overrides,
  });
}

async function issuesOf(promise: Promise<unknown>) {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(ValidationError);
  return (error as ValidationError).issues;
}

const values = async (app: App, vehicleId: string, metric: string) =>
  (await app.metrics.history(vehicleId, metric)).points.map((p) => p.value);

describe("metric definitions (5.1)", () => {
  it("defines a metric with unit, axis and limits, and records to it at once with no other change", async () => {
    const { app, vehicle } = await setup();
    const metric = await app.metrics.define({
      name: "tread front left",
      unit: "mm",
      xAxis: "odometer",
      lowerLimit: 3,
    });
    expect(metric).toMatchObject({
      name: "tread front left",
      unit: "mm",
      kind: "measured",
      xAxis: "odometer",
      lowerLimit: 3,
      upperLimit: null,
      builtin: false,
      derivedKey: null,
    });
    expect((await app.metrics.list()).map((m) => m.name)).toContain("tread front left");

    await app.measurements.record(vehicle.id, { metric: metric.id, observedAt: "2026-03-12T10:00:00Z", value: 5.2 });
    expect(await values(app, vehicle.id, "tread front left")).toEqual([5.2]);
  });

  it("defaults the axis to time and accepts no limits", async () => {
    const { app } = await setup();
    const metric = await app.metrics.define({ name: "cabin humidity", unit: "%" });
    expect(metric).toMatchObject({ xAxis: "time", lowerLimit: null, upperLimit: null });
  });

  it("rejects a lower limit above the upper limit, and accepts equal limits", async () => {
    const { app } = await setup();
    const issues = await issuesOf(app.metrics.define({ name: "x", unit: "mm", lowerLimit: 5, upperLimit: 3 }));
    expect(issues[0]).toMatchObject({ field: "lowerLimit" });
    expect(await app.metrics.define({ name: "y", unit: "mm", lowerLimit: 3, upperLimit: 3 })).toMatchObject({
      lowerLimit: 3,
      upperLimit: 3,
    });
    expect(await app.metrics.define({ name: "z", unit: "mm", upperLimit: 0.05 })).toMatchObject({ upperLimit: 0.05 });
  });

  it("rejects a missing name or unit and a bad axis", async () => {
    const { app } = await setup();
    expect((await issuesOf(app.metrics.define({} as never))).map((i) => i.field).sort()).toEqual(["name", "unit"]);
    await expect(app.metrics.define({ name: "x", unit: "mm", xAxis: "diagonal" as never })).rejects.toBeInstanceOf(
      ValidationError,
    );
  });

  it("refuses a name already used by a metric or an alias, ignoring case and spacing", async () => {
    const { app } = await setup();
    await app.metrics.define({ name: "Tread Front Left", unit: "mm" });
    await expect(app.metrics.define({ name: "  tread   front left ", unit: "mm" })).rejects.toBeInstanceOf(ConflictError);
    await expect(app.metrics.define({ name: "pack voltage", unit: "V" })).rejects.toBeInstanceOf(ConflictError);
    await expect(app.metrics.define({ name: "12V battery voltage", unit: "V" })).rejects.toBeInstanceOf(ConflictError);
  });

  it("changes axis and limits, validating the limits against what is already set", async () => {
    const { app } = await setup();
    const metric = await app.metrics.define({ name: "tread", unit: "mm", lowerLimit: 3 });

    const updated = await app.metrics.update(metric.id, { xAxis: "odometer", upperLimit: 8 });
    expect(updated).toMatchObject({ xAxis: "odometer", lowerLimit: 3, upperLimit: 8 });

    await expect(app.metrics.update(metric.id, { lowerLimit: 9 })).rejects.toBeInstanceOf(ValidationError);
    expect(await app.metrics.update(metric.id, { lowerLimit: null })).toMatchObject({ lowerLimit: null, upperLimit: 8 });
  });

  it("renames a custom metric but never a built-in one, and never changes a unit", async () => {
    const { app } = await setup();
    const metric = await app.metrics.define({ name: "tread", unit: "mm" });
    expect((await app.metrics.update(metric.id, { name: "tread depth" })).name).toBe("tread depth");
    await expect(app.metrics.update(metric.id, { unit: "cm" } as never)).rejects.toBeInstanceOf(ValidationError);
    await expect(app.metrics.update("12V battery voltage", { name: "aux" })).rejects.toBeInstanceOf(ConflictError);

    await app.metrics.define({ name: "other", unit: "mm" });
    await expect(app.metrics.update(metric.id, { name: "OTHER" })).rejects.toBeInstanceOf(ConflictError);
  });

  it("allows limits on a built-in metric", async () => {
    const { app } = await setup();
    const updated = await app.metrics.update("12V battery voltage", { lowerLimit: 11.8 });
    expect(updated).toMatchObject({ lowerLimit: 11.8, builtin: true, name: "12V battery voltage" });
  });

  it("finds a metric by id, name or alias and reports an unknown one", async () => {
    const { app } = await setup();
    const byName = await app.metrics.get("12v battery voltage");
    expect((await app.metrics.get(byName.id)).id).toBe(byName.id);
    expect((await app.metrics.get("AUX battery voltage")).id).toBe(byName.id);
    await expect(app.metrics.get("nope")).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe("built-in starter metrics (5.1a)", () => {
  it("provides the four voltage metrics in volts", async () => {
    const { app } = await setup();
    const builtin = (await app.metrics.list()).filter((m) => m.builtin && m.kind === "measured");
    expect(builtin.map((m) => [m.name, m.unit]).sort()).toEqual([
      ["12V battery voltage", "V"],
      ["high-voltage pack voltage", "V"],
      ["maximum cell voltage", "V"],
      ["minimum cell voltage", "V"],
    ]);
  });

  it("mirrors a garage key that matches a starter metric as a measurement", async () => {
    const { app, vehicle } = await setup();
    const saved = stored(
      await visit(app, vehicle.id, [{ key: "12v battery voltage", value: "12.6" }], { date: "2026-03-12", odometer: 10000 }),
    );

    const measurement = await app.measurements.forKeyValue(saved.keyValues[0]!.id);
    expect(measurement).toMatchObject({
      vehicleId: vehicle.id,
      value: 12.6,
      unit: "V",
      valueText: "12.6",
      odometer: 10000,
      serviceRecordId: saved.id,
      keyValueId: saved.keyValues[0]!.id,
      source: "garage report",
      observedAt: "2026-03-12T12:00:00.000Z",
    });
    expect(await values(app, vehicle.id, "12V battery voltage")).toEqual([12.6]);
  });

  it("matches known aliases of the garage report", async () => {
    const { app, vehicle } = await setup();
    stored(
      await visit(app, vehicle.id, [
        { key: "HV Battery voltage", value: "352.4", unit: "V" },
        { key: "Min Battery Cell Voltage", value: "3.905", unit: "V" },
        { key: "Max cell voltage", value: "3.912", unit: "V" },
      ]),
    );
    expect(await values(app, vehicle.id, "high-voltage pack voltage")).toEqual([352.4]);
    expect(await values(app, vehicle.id, "minimum cell voltage")).toEqual([3.905]);
    expect(await values(app, vehicle.id, "maximum cell voltage")).toEqual([3.912]);
  });

  it("leaves an unmatched key as a plain detail", async () => {
    const { app, vehicle } = await setup();
    const saved = stored(
      await visit(app, vehicle.id, [
        { key: "coolant level", value: "OK" },
        { key: "tread front left", value: "5.2", unit: "mm" },
      ]),
    );
    for (const kv of saved.keyValues) expect(await app.measurements.forKeyValue(kv.id)).toBeNull();
  });

  it("leaves a non-numeric value under a matching key as a plain detail", async () => {
    const { app, vehicle } = await setup();
    const saved = stored(await visit(app, vehicle.id, [{ key: "12V battery voltage", value: "good" }]));
    expect(await app.measurements.forKeyValue(saved.keyValues[0]!.id)).toBeNull();
  });

  it("rejects a value in the wrong unit and saves nothing", async () => {
    const { app, vehicle } = await setup();
    const issues = await issuesOf(visit(app, vehicle.id, [{ key: "12V battery voltage", value: "12600", unit: "mV" }]));
    expect(issues[0]).toMatchObject({ field: "unit" });
    expect(issues[0]?.message).toMatch(/measured in V/);
    expect(await app.serviceRecords.list(vehicle.id)).toEqual([]);
  });

  it("accepts the right unit however it is written", async () => {
    const { app, vehicle } = await setup();
    stored(await visit(app, vehicle.id, [{ key: "12V battery voltage", value: "12.6", unit: "v" }]));
  });

  it("gives a voltage the state of charge reported at the visit, but not other metrics", async () => {
    const { app, vehicle } = await setup();
    await app.metrics.define({ name: "tread front left", unit: "mm" });
    const saved = stored(
      await visit(
        app,
        vehicle.id,
        [
          { key: "HV Battery voltage", value: "352.4" },
          { key: "tread front left", value: "5.2" },
        ],
        { socPercent: 80 },
      ),
    );
    expect((await app.measurements.forKeyValue(saved.keyValues[0]!.id))?.socPercent).toBe(80);
    expect((await app.measurements.forKeyValue(saved.keyValues[1]!.id))?.socPercent).toBeNull();
  });
});

describe("derived metrics (5.1b)", () => {
  it("provides the computed analytics as read-only derived metrics", async () => {
    const { app } = await setup();
    const derived = (await app.metrics.list()).filter((m) => m.kind === "derived");
    expect(derived.map((m) => m.derivedKey).sort()).toEqual([
      "battery_capacity_estimate",
      "cell_voltage_spread",
      "charger_energy_per_point_ac",
      "charger_energy_per_point_dc",
      "charging_efficiency_ac",
      "charging_efficiency_dc",
      "charging_power_average_ac",
      "charging_power_average_dc",
      "charging_power_peak_ac",
      "charging_power_peak_dc",
      "energy_efficiency_battery",
      "energy_efficiency_charger",
    ]);
    expect(derived.every((m) => m.builtin)).toBe(true);
  });

  it("refuses to record a measurement against a derived metric and says it is computed", async () => {
    const { app, vehicle } = await setup();
    const issues = await issuesOf(
      app.measurements.record(vehicle.id, { metric: "cell voltage spread", observedAt: "2026-03-12T10:00:00Z", value: 0.007 }),
    );
    expect(issues[0]).toMatchObject({ field: "metric" });
    expect(issues[0]?.message).toMatch(/computed/);
  });

  it("serves a derived metric's history through the same interface as a measured one", async () => {
    const { app, vehicle } = await setup();
    const point = (observedAt: string, value: number, odometer: number): MetricPoint => ({
      observedAt,
      value,
      odometer,
      source: null,
      method: null,
      phase: null,
      groupLabel: null,
      restState: null,
      socPercent: 80,
      temperatureC: null,
      serviceRecordId: null,
      measurementId: null,
    });
    app.metrics.registerDerivedSource("cell_voltage_spread", async ({ vehicle: v }) => {
      expect(v.id).toBe(vehicle.id);
      return [point("2026-01-10T12:00:00.000Z", 0.01, 5000), point("2026-03-10T12:00:00.000Z", 0.007, 10000)];
    });

    const history = await app.metrics.history(vehicle.id, "cell voltage spread");
    expect(history.computed).toBe(true);
    expect(history.unit).toBe("V");
    expect(history.points.map((p) => [p.value, p.odometer, p.measurementId])).toEqual([
      [0.01, 5000, null],
      [0.007, 10000, null],
    ]);

    const recent = await app.metrics.history(vehicle.id, "cell voltage spread", { from: "2026-02-01T00:00:00Z" });
    expect(recent.points.map((p) => p.value)).toEqual([0.007]);
  });

  it("has an empty history for a derived metric whose computation is not registered", async () => {
    const { app, vehicle } = await setup();
    const history = await app.metrics.history(vehicle.id, "battery capacity estimate");
    expect(history).toMatchObject({ computed: true, points: [] });
  });

  it("states a distance-based derived unit in the vehicle's own distance unit", async () => {
    const { app, vehicle } = await setup();
    const miles = await registerVehicle(app, { name: "US EV", distanceUnit: "mi" });
    expect((await app.metrics.history(vehicle.id, "energy efficiency (battery-side)")).unit).toBe("kWh/100 km");
    expect((await app.metrics.history(miles.id, "energy efficiency (battery-side)")).unit).toBe("kWh/100 mi");
    expect((await app.metrics.history(miles.id, "battery capacity estimate")).unit).toBe("kWh");
  });

  it("reports an unknown vehicle or metric", async () => {
    const { app, vehicle } = await setup();
    await expect(app.metrics.history("nope", "cell voltage spread")).rejects.toBeInstanceOf(NotFoundError);
    await expect(app.metrics.history(vehicle.id, "nope")).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe("recording measurements (5.2)", () => {
  const reading = { observedAt: "2026-03-12T10:00:00Z" };

  it("stores a reading from a service with its source, linked to the visit", async () => {
    const { app, vehicle } = await setup();
    const saved = stored(await visit(app, vehicle.id, []));
    await app.metrics.define({ name: "tread front left", unit: "mm" });

    const measurement = await app.measurements.record(vehicle.id, {
      metric: "tread front left",
      ...reading,
      value: 5.2,
      unit: "mm",
      odometer: 10000,
      serviceRecordId: saved.id,
      source: "garage report",
      method: "depth gauge",
    });
    expect(measurement).toMatchObject({
      vehicleId: vehicle.id,
      value: 5.2,
      unit: "mm",
      odometer: 10000,
      serviceRecordId: saved.id,
      keyValueId: null,
      source: "garage report",
      method: "depth gauge",
      observedAt: "2026-03-12T10:00:00.000Z",
    });
  });

  it("rejects millivolts for a volt metric and states the expected unit", async () => {
    const { app, vehicle } = await setup();
    const issues = await issuesOf(
      app.measurements.record(vehicle.id, { metric: "12V battery voltage", ...reading, value: 12600, unit: "mV" }),
    );
    expect(issues[0]).toMatchObject({ field: "unit" });
    expect(issues[0]?.message).toMatch(/measured in V/);
    expect(await values(app, vehicle.id, "12V battery voltage")).toEqual([]);
  });

  it("takes the metric's unit when none is given, and accepts it in any case", async () => {
    const { app, vehicle } = await setup();
    expect((await app.measurements.record(vehicle.id, { metric: "12V battery voltage", ...reading, value: 12.6 })).unit).toBe("V");
    expect(
      (await app.measurements.record(vehicle.id, { metric: "12V battery voltage", ...reading, value: 12.5, unit: "v" })).unit,
    ).toBe("V");
  });

  it("treats a missing reading as absent, never zero", async () => {
    const { app, vehicle } = await setup();
    expect(await values(app, vehicle.id, "12V battery voltage")).toEqual([]);
    await expect(
      app.measurements.record(vehicle.id, { metric: "12V battery voltage", ...reading } as never),
    ).rejects.toBeInstanceOf(ValidationError);
    await app.measurements.record(vehicle.id, { metric: "12V battery voltage", observedAt: "2026-01-01T08:00:00Z", value: 12.6 });
    await app.measurements.record(vehicle.id, { metric: "12V battery voltage", observedAt: "2026-06-01T08:00:00Z", value: 12.4 });
    const history = await app.metrics.history(vehicle.id, "12V battery voltage", {
      from: "2026-02-01T00:00:00Z",
      to: "2026-05-01T00:00:00Z",
    });
    expect(history.points).toEqual([]);
  });

  it("rejects values that are not finite numbers", async () => {
    const { app, vehicle } = await setup();
    for (const value of [Number.NaN, Number.POSITIVE_INFINITY, "12.6"]) {
      await expect(
        app.measurements.record(vehicle.id, { metric: "12V battery voltage", ...reading, value: value as number }),
      ).rejects.toBeInstanceOf(ValidationError);
    }
  });

  it("finds the metric by id, name or alias", async () => {
    const { app, vehicle } = await setup();
    const metric = await app.metrics.get("12V battery voltage");
    for (const reference of [metric.id, "12v BATTERY voltage", "aux battery voltage"]) {
      await app.measurements.record(vehicle.id, { metric: reference, ...reading, value: 12.6 });
    }
    expect(await values(app, vehicle.id, metric.id)).toHaveLength(3);
    await expect(
      app.measurements.record(vehicle.id, { metric: "nope", ...reading, value: 1 }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("reports an unknown vehicle and refuses a service record of another vehicle", async () => {
    const { app, vehicle } = await setup();
    await expect(
      app.measurements.record("nope", { metric: "12V battery voltage", ...reading, value: 12.6 }),
    ).rejects.toBeInstanceOf(NotFoundError);

    const other = await registerVehicle(app, { name: "Second car" });
    const foreign = stored(await visit(app, other.id, []));
    await expect(
      app.measurements.record(vehicle.id, { metric: "12V battery voltage", ...reading, value: 12.6, serviceRecordId: foreign.id }),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      app.measurements.record(vehicle.id, { metric: "12V battery voltage", ...reading, value: 12.6, serviceRecordId: "nope" }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("refuses a reading dated after a sold vehicle's closing date", async () => {
    const { app, vehicle } = await setup();
    stored(await app.vehicles.close(vehicle.id, { status: "sold", date: "2026-03-01" }));
    await expect(
      app.measurements.record(vehicle.id, { metric: "12V battery voltage", ...reading, value: 12.6 }),
    ).rejects.toBeInstanceOf(RecordsClosedError);
  });

  it("stores before/after phase and group, and lists history oldest first", async () => {
    const { app, vehicle } = await setup();
    await app.metrics.define({ name: "front left camber", unit: "deg" });
    for (const [observedAt, value, phase] of [
      ["2026-03-12T10:05:00Z", -0.3, "after"],
      ["2026-03-12T10:00:00Z", -0.8, "before"],
    ] as const) {
      await app.measurements.record(vehicle.id, {
        metric: "front left camber",
        observedAt,
        value,
        phase,
        group: "wheel alignment",
      });
    }
    const points = (await app.metrics.history(vehicle.id, "front left camber")).points;
    expect(points.map((p) => [p.value, p.phase, p.groupLabel])).toEqual([
      [-0.8, "before", "wheel alignment"],
      [-0.3, "after", "wheel alignment"],
    ]);
    await expect(
      app.measurements.record(vehicle.id, { metric: "front left camber", ...reading, value: 0, phase: "during" as never }),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it("keeps readings from different sources separate and queryable by source", async () => {
    const { app, vehicle } = await setup();
    await app.measurements.record(vehicle.id, { metric: "12V battery voltage", observedAt: "2026-03-01T10:00:00Z", value: 12.6, source: "garage report" });
    await app.measurements.record(vehicle.id, { metric: "12V battery voltage", observedAt: "2026-03-08T10:00:00Z", value: 12.4, source: "own check" });
    await app.measurements.record(vehicle.id, { metric: "12V battery voltage", observedAt: "2026-03-15T10:00:00Z", value: 12.5 });

    const all = await app.metrics.history(vehicle.id, "12V battery voltage");
    expect(all.points.map((p) => p.source)).toEqual(["garage report", "own check", null]);
    const own = await app.metrics.history(vehicle.id, "12V battery voltage", { source: "own check" });
    expect(own.points.map((p) => p.value)).toEqual([12.4]);
  });

  it("suggests source names used before", async () => {
    const { app, vehicle } = await setup();
    await app.measurements.record(vehicle.id, { metric: "12V battery voltage", observedAt: "2026-03-01T10:00:00Z", value: 12.6, source: "garage report" });
    await app.measurements.record(vehicle.id, { metric: "12V battery voltage", observedAt: "2026-03-08T10:00:00Z", value: 12.4, source: "own check" });
    expect(await app.measurements.suggestSources("gar")).toEqual(["garage report"]);
    expect(await app.measurements.suggestSources("")).toEqual(["garage report", "own check"]);
    expect(await app.measurements.suggestSources("zzz")).toEqual([]);
  });
});

describe("promoting a key to a metric (5.3)", () => {
  async function threeServices(app: App, vehicleId: string, extra: KeyValueInput[] = []) {
    stored(await visit(app, vehicleId, [{ key: "tread front left", value: "6.0", unit: "mm" }, ...extra]));
    stored(await visit(app, vehicleId, [{ key: "tread front left", value: "5.6", unit: "mm" }]));
    stored(await visit(app, vehicleId, [{ key: "tread front left", value: "5.2", unit: "mm" }]));
  }

  it("turns three numeric values into a metric and three measurements in order", async () => {
    const { app, vehicle } = await setup();
    await threeServices(app, vehicle.id);

    const result = await app.metrics.promoteKey("tread front left");
    expect(result).toMatchObject({ converted: 3, skippedTotal: 0, skipped: { nonNumeric: 0, differentUnit: 0 } });
    expect(result.metric).toMatchObject({ name: "tread front left", unit: "mm", kind: "measured", builtin: false });

    const history = await app.metrics.history(vehicle.id, result.metric.id);
    expect(history.points.map((p) => p.value)).toEqual([6, 5.6, 5.2]);
    expect(history.points.every((p) => p.source === "garage report" && p.serviceRecordId !== null)).toBe(true);
  });

  it("leaves non-numeric values as plain details and reports how many were skipped", async () => {
    const { app, vehicle } = await setup();
    stored(await visit(app, vehicle.id, [{ key: "tread front left", value: "6.0", unit: "mm" }]));
    const odd = stored(await visit(app, vehicle.id, [{ key: "tread front left", value: "OK" }]));
    stored(await visit(app, vehicle.id, [{ key: "tread front left", value: "5.2", unit: "mm" }]));

    const result = await app.metrics.promoteKey("tread front left");
    expect(result).toMatchObject({ converted: 2, skipped: { nonNumeric: 1, differentUnit: 0 }, skippedTotal: 1 });
    expect(await app.measurements.forKeyValue(odd.keyValues[0]!.id)).toBeNull();
    expect((await app.serviceRecords.get(odd.id)).keyValues[0]?.valueText).toBe("OK");
  });

  it("leaves values given in another unit, and says so", async () => {
    const { app, vehicle } = await setup();
    stored(await visit(app, vehicle.id, [{ key: "tread front left", value: "6.0", unit: "mm" }]));
    stored(await visit(app, vehicle.id, [{ key: "tread front left", value: "5.8", unit: "mm" }]));
    stored(await visit(app, vehicle.id, [{ key: "tread front left", value: "0.52", unit: "cm" }]));

    const result = await app.metrics.promoteKey("tread front left");
    expect(result).toMatchObject({ converted: 2, skipped: { nonNumeric: 0, differentUnit: 1 } });
    expect(result.metric.unit).toBe("mm");
  });

  it("carries the group and phase over", async () => {
    const { app, vehicle } = await setup();
    stored(
      await visit(app, vehicle.id, [
        { key: "front left camber", value: "-0.8", unit: "deg", group: "wheel alignment", phase: "before" },
        { key: "front left camber", value: "-0.3", unit: "deg", group: "wheel alignment", phase: "after" },
      ]),
    );
    const result = await app.metrics.promoteKey("front left camber");
    expect(result.converted).toBe(2);

    const points = (await app.metrics.history(vehicle.id, result.metric.id)).points;
    expect(points.map((p) => [p.value, p.phase, p.groupLabel]).sort()).toEqual([
      [-0.3, "after", "wheel alignment"],
      [-0.8, "before", "wheel alignment"],
    ]);
  });

  it("takes the unit used most often, or the one given", async () => {
    const { app, vehicle } = await setup();
    stored(await visit(app, vehicle.id, [{ key: "pad thickness", value: "9", unit: "mm" }]));
    stored(await visit(app, vehicle.id, [{ key: "pad thickness", value: "8", unit: "mm" }]));
    stored(await visit(app, vehicle.id, [{ key: "pad thickness", value: "0.7", unit: "cm" }]));
    expect((await app.metrics.promoteKey("pad thickness", { unit: "cm" })).metric.unit).toBe("cm");
  });

  it("asks for a unit when none of the values has one", async () => {
    const { app, vehicle } = await setup();
    stored(await visit(app, vehicle.id, [{ key: "pad wear", value: "20" }]));
    const issues = await issuesOf(app.metrics.promoteKey("pad wear"));
    expect(issues[0]).toMatchObject({ field: "unit" });
    expect((await app.metrics.promoteKey("pad wear", { unit: "%" })).converted).toBe(1);
  });

  it("matches the key whatever its case and spacing, across vehicles", async () => {
    const { app, vehicle } = await setup();
    const second = await registerVehicle(app, { name: "Second car" });
    stored(await visit(app, vehicle.id, [{ key: "Tread Front Left", value: "6.0", unit: "mm" }]));
    stored(await visit(app, second.id, [{ key: "tread  front left", value: "7.0", unit: "mm" }]));

    const result = await app.metrics.promoteKey("TREAD FRONT LEFT");
    expect(result.converted).toBe(2);
    expect(await values(app, vehicle.id, result.metric.id)).toEqual([6]);
    expect(await values(app, second.id, result.metric.id)).toEqual([7]);
  });

  it("can name the metric differently and still match the key it was promoted from", async () => {
    const { app, vehicle } = await setup();
    stored(await visit(app, vehicle.id, [{ key: "tread fl", value: "6.0", unit: "mm" }]));
    const result = await app.metrics.promoteKey("tread fl", { name: "front left tread", xAxis: "odometer", lowerLimit: 3 });
    expect(result.metric).toMatchObject({ name: "front left tread", xAxis: "odometer", lowerLimit: 3 });

    const later = stored(await visit(app, vehicle.id, [{ key: "tread fl", value: "5.5", unit: "mm" }]));
    expect(await app.measurements.forKeyValue(later.keyValues[0]!.id)).not.toBeNull();
    expect(await values(app, vehicle.id, "front left tread")).toEqual([6, 5.5]);
  });

  it("refuses an unknown key, a key that is already a metric and a name that is taken", async () => {
    const { app, vehicle } = await setup();
    await expect(app.metrics.promoteKey("never used")).rejects.toBeInstanceOf(NotFoundError);

    stored(await visit(app, vehicle.id, [{ key: "tread front left", value: "6.0", unit: "mm" }]));
    await app.metrics.promoteKey("tread front left");
    await expect(app.metrics.promoteKey("tread front left")).rejects.toBeInstanceOf(ConflictError);

    stored(await visit(app, vehicle.id, [{ key: "pad thickness", value: "9", unit: "mm" }]));
    await expect(app.metrics.promoteKey("pad thickness", { name: "tread front left" })).rejects.toBeInstanceOf(ConflictError);
    await expect(app.metrics.promoteKey("pad thickness", { lowerLimit: 9, upperLimit: 3 })).rejects.toBeInstanceOf(
      ValidationError,
    );
  });

  it("changes nothing when a promotion is refused", async () => {
    const { app, vehicle } = await setup();
    stored(await visit(app, vehicle.id, [{ key: "pad wear", value: "20" }]));
    const before = (await app.metrics.list()).length;
    await expect(app.metrics.promoteKey("pad wear")).rejects.toBeInstanceOf(ValidationError);
    expect((await app.metrics.list()).length).toBe(before);
  });
});

describe("promoted keys stay linked (5.3a)", () => {
  async function promoted() {
    const ctx = await setup();
    const first = stored(await visit(ctx.app, ctx.vehicle.id, [{ key: "tread front left", value: "6.0", unit: "mm" }]));
    const result = await ctx.app.metrics.promoteKey("tread front left");
    return { ...ctx, first, metric: result.metric };
  }

  it("creates a measurement for a later service with the promoted key, with no further step", async () => {
    const { app, vehicle, metric } = await promoted();
    const next = stored(await visit(app, vehicle.id, [{ key: "tread front left", value: "5.6", unit: "mm" }]));

    expect(await app.measurements.forKeyValue(next.keyValues[0]!.id)).toMatchObject({ value: 5.6, metricId: metric.id });
    expect(await values(app, vehicle.id, metric.id)).toEqual([6, 5.6]);
  });

  it("also converts a detail added to an existing record", async () => {
    const { app, vehicle, first, metric } = await promoted();
    await app.serviceRecords.keyValues.add(first.id, { key: "Tread Front Left", value: "5.9", unit: "mm" });
    expect(await values(app, vehicle.id, metric.id)).toEqual([6, 5.9]);
  });

  it("updates the one measurement when the detail is edited, leaving no duplicate", async () => {
    const { app, vehicle, first, metric } = await promoted();
    const kvId = first.keyValues[0]!.id;
    const before = (await app.measurements.forKeyValue(kvId))!;

    app.setNow("2026-04-01T00:00:00.000Z");
    await app.serviceRecords.keyValues.update(kvId, { value: "5.0" });

    const after = (await app.measurements.forKeyValue(kvId))!;
    expect(after).toMatchObject({ id: before.id, value: 5, valueText: "5.0", createdAt: before.createdAt });
    expect(await values(app, vehicle.id, metric.id)).toEqual([5]);
    expect((await app.measurements.changes(before.id)).map((c) => [c.previousValue, c.newValue])).toEqual([[6, 5]]);
  });

  it("rejects an edit that gives the detail the wrong unit", async () => {
    const { app, first } = await promoted();
    const kvId = first.keyValues[0]!.id;
    const issues = await issuesOf(app.serviceRecords.keyValues.update(kvId, { unit: "cm" }));
    expect(issues[0]).toMatchObject({ field: "unit" });
    expect((await app.serviceRecords.get(first.id)).keyValues[0]).toMatchObject({ unit: "mm", valueText: "6.0" });
  });

  it("carries a changed phase or group to the measurement", async () => {
    const { app, vehicle, first, metric } = await promoted();
    await app.serviceRecords.keyValues.update(first.keyValues[0]!.id, { phase: "after", group: "wheel alignment" });
    const point = (await app.metrics.history(vehicle.id, metric.id)).points[0]!;
    expect([point.phase, point.groupLabel]).toEqual(["after", "wheel alignment"]);
  });

  it("makes the measurement follow the visit's date, odometer and state of charge when the visit is edited", async () => {
    const { app, vehicle, first, metric } = await promoted();
    stored(await app.serviceRecords.update(first.id, { date: "2025-01-20", odometer: 1500 }));
    const point = (await app.metrics.history(vehicle.id, metric.id)).points[0]!;
    expect(point).toMatchObject({ observedAt: "2025-01-20T12:00:00.000Z", odometer: 1500 });
  });

  it("removes the measurement when the detail is removed or stops being a number", async () => {
    const { app, vehicle, first, metric } = await promoted();
    const second = stored(await visit(app, vehicle.id, [{ key: "tread front left", value: "5.6", unit: "mm" }]));

    await app.serviceRecords.keyValues.update(second.keyValues[0]!.id, { value: "worn" });
    expect(await values(app, vehicle.id, metric.id)).toEqual([6]);
    expect(await app.measurements.forKeyValue(second.keyValues[0]!.id)).toBeNull();

    await app.serviceRecords.keyValues.remove(first.keyValues[0]!.id);
    expect(await values(app, vehicle.id, metric.id)).toEqual([]);
  });

  it("moves a measurement to another metric when the key changes, and drops it when the key matches none", async () => {
    const { app, vehicle, first, metric } = await promoted();
    await app.metrics.define({ name: "pad thickness", unit: "mm" });
    const kvId = first.keyValues[0]!.id;

    await app.serviceRecords.keyValues.update(kvId, { key: "pad thickness" });
    expect(await values(app, vehicle.id, metric.id)).toEqual([]);
    expect(await values(app, vehicle.id, "pad thickness")).toEqual([6]);

    await app.serviceRecords.keyValues.update(kvId, { key: "something else" });
    expect(await values(app, vehicle.id, "pad thickness")).toEqual([]);
  });

  it("removes the measurements that mirror a deleted record but keeps ones recorded on their own", async () => {
    const { app, vehicle, first, metric } = await promoted();
    const own = await app.measurements.record(vehicle.id, {
      metric: metric.id,
      observedAt: "2025-01-12T10:00:00Z",
      value: 6.1,
      serviceRecordId: first.id,
    });

    await app.serviceRecords.delete(first.id);

    expect(await values(app, vehicle.id, metric.id)).toEqual([6.1]);
    expect((await app.measurements.get(own.id)).serviceRecordId).toBeNull();
  });

  it("allows only one measurement per detail at the database level", async () => {
    const { app, first } = await promoted();
    const existing = (await app.measurements.forKeyValue(first.keyValues[0]!.id))!;
    await expect(
      app.uow.run((repos) => repos.measurements.insert({ ...existing, id: "another-id" })),
    ).rejects.toThrow(/UNIQUE/i);
  });
});

describe("measurement context (5.4)", () => {
  it("stores and returns rest state, state of charge and temperature", async () => {
    const { app, vehicle } = await setup();
    await app.measurements.record(vehicle.id, {
      metric: "12V battery voltage",
      observedAt: "2026-03-12T10:00:00Z",
      value: 12.6,
      restState: "at_rest",
      temperatureC: 31.5,
    });
    await app.measurements.record(vehicle.id, {
      metric: "high-voltage pack voltage",
      observedAt: "2026-03-12T10:00:00Z",
      value: 352.4,
      socPercent: 80,
    });

    const twelve = (await app.metrics.history(vehicle.id, "12V battery voltage")).points[0]!;
    expect(twelve).toMatchObject({ restState: "at_rest", temperatureC: 31.5, socPercent: null });
    const pack = (await app.metrics.history(vehicle.id, "high-voltage pack voltage")).points[0]!;
    expect(pack).toMatchObject({ socPercent: 80, restState: null, temperatureC: null });
  });

  it("leaves context absent when it is not given, never filling it in", async () => {
    const { app, vehicle } = await setup();
    const m = await app.measurements.record(vehicle.id, { metric: "12V battery voltage", observedAt: "2026-03-12T10:00:00Z", value: 12.6 });
    expect([m.restState, m.socPercent, m.temperatureC]).toEqual([null, null, null]);
  });

  it("rejects an unknown rest state, an out-of-range state of charge and an implausible temperature", async () => {
    const { app, vehicle } = await setup();
    const base = { metric: "12V battery voltage", observedAt: "2026-03-12T10:00:00Z", value: 12.6 };
    await expect(app.measurements.record(vehicle.id, { ...base, restState: "idle" as never })).rejects.toBeInstanceOf(ValidationError);
    await expect(app.measurements.record(vehicle.id, { ...base, socPercent: 120 })).rejects.toBeInstanceOf(ValidationError);
    await expect(app.measurements.record(vehicle.id, { ...base, temperatureC: 400 })).rejects.toBeInstanceOf(ValidationError);
  });
});

describe("weekly check (5.5)", () => {
  const entry = { recordedAt: "2026-03-14T08:00:00Z", odometer: 12430 };

  it("stores the reading and both voltage measurements from one entry", async () => {
    const { app, vehicle } = await setup();
    const result = stored(
      await app.measurements.weeklyCheck(vehicle.id, {
        ...entry,
        socPercent: 80,
        voltage12V: 12.6,
        twelveVoltRestState: "at_rest",
        packVoltage: 380,
      }),
    );

    expect(result.reading).toMatchObject({
      value: 12430,
      socPercent: 80,
      origin: "manual",
      originId: null,
      recordedAt: "2026-03-14T08:00:00.000Z",
    });
    expect(await app.odometer.history(vehicle.id)).toHaveLength(1);

    const twelve = (await app.metrics.history(vehicle.id, "12V battery voltage")).points;
    expect(twelve).toHaveLength(1);
    expect(twelve[0]).toMatchObject({ value: 12.6, restState: "at_rest", socPercent: null, source: "own check", odometer: 12430 });

    const pack = (await app.metrics.history(vehicle.id, "high-voltage pack voltage")).points;
    expect(pack[0]).toMatchObject({ value: 380, socPercent: 80, restState: null, source: "own check", odometer: 12430 });
    expect(result.measurements).toHaveLength(2);
  });

  it("stores only the odometer reading when nothing else is entered", async () => {
    const { app, vehicle } = await setup();
    const result = stored(await app.measurements.weeklyCheck(vehicle.id, entry));
    expect(result.measurements).toEqual([]);
    expect(result.reading.value).toBe(12430);
    expect(await values(app, vehicle.id, "12V battery voltage")).toEqual([]);
  });

  it("leaves rest state and state of charge absent when they are not given", async () => {
    const { app, vehicle } = await setup();
    stored(await app.measurements.weeklyCheck(vehicle.id, { ...entry, voltage12V: 12.6, packVoltage: 380 }));
    const twelve = (await app.metrics.history(vehicle.id, "12V battery voltage")).points[0]!;
    const pack = (await app.metrics.history(vehicle.id, "high-voltage pack voltage")).points[0]!;
    expect([twelve.restState, pack.socPercent]).toEqual([null, null]);
  });

  it("applies the odometer checks and stores nothing, readings included, until confirmed", async () => {
    const { app, vehicle } = await setup();
    stored(await app.odometer.record(vehicle.id, { recordedAt: "2026-03-01T08:00:00Z", value: 20000 }));

    const result = await app.measurements.weeklyCheck(vehicle.id, { ...entry, voltage12V: 12.6, packVoltage: 380 });
    expect(result.status).toBe("needs_confirmation");
    if (result.status === "needs_confirmation") {
      expect(result.warnings.map((w) => w.code)).toEqual(["odometer_lower_than_previous"]);
    }
    expect(await app.odometer.history(vehicle.id)).toHaveLength(1);
    expect(await values(app, vehicle.id, "12V battery voltage")).toEqual([]);
    expect(await values(app, vehicle.id, "high-voltage pack voltage")).toEqual([]);

    const confirmed = stored(
      await app.measurements.weeklyCheck(vehicle.id, { ...entry, voltage12V: 12.6, packVoltage: 380 }, { confirm: true }),
    );
    expect(confirmed.reading.confirmedDespiteWarning).toBe(true);
    expect(await values(app, vehicle.id, "12V battery voltage")).toEqual([12.6]);
    expect(await app.odometer.history(vehicle.id)).toHaveLength(2);
  });

  it("flags an extra digit like any other odometer reading", async () => {
    const { app, vehicle } = await setup();
    stored(await app.measurements.weeklyCheck(vehicle.id, entry));
    const result = await app.measurements.weeklyCheck(vehicle.id, { recordedAt: "2026-03-21T08:00:00Z", odometer: 124300 });
    expect(result.status).toBe("needs_confirmation");
  });

  it("rejects invalid input and stores nothing", async () => {
    const { app, vehicle } = await setup();
    for (const bad of [
      { ...entry, voltage12V: -1 },
      { ...entry, packVoltage: 5000 },
      { ...entry, socPercent: 120 },
      { ...entry, twelveVoltRestState: "idle" as never },
      { recordedAt: entry.recordedAt },
      { ...entry, odometer: 12430.5 },
    ]) {
      await expect(app.measurements.weeklyCheck(vehicle.id, bad as never)).rejects.toBeInstanceOf(ValidationError);
    }
    expect(await app.odometer.history(vehicle.id)).toEqual([]);
  });

  it("refuses a check dated after a sold vehicle's closing date, and an unknown vehicle", async () => {
    const { app, vehicle } = await setup();
    stored(await app.vehicles.close(vehicle.id, { status: "sold", date: "2026-03-01" }));
    await expect(app.measurements.weeklyCheck(vehicle.id, entry)).rejects.toBeInstanceOf(RecordsClosedError);
    await expect(app.measurements.weeklyCheck("nope", entry)).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe("correcting and deleting measurements (5.6)", () => {
  async function oneReading() {
    const ctx = await setup();
    const measurement = await ctx.app.measurements.record(ctx.vehicle.id, {
      metric: "12V battery voltage",
      observedAt: "2026-03-12T10:00:00Z",
      value: 12.6,
      source: "own check",
    });
    return { ...ctx, measurement };
  }

  it("corrects a value, keeps the old one in the history and charts the new one", async () => {
    const { app, vehicle, measurement } = await oneReading();
    app.setNow("2026-03-13T00:00:00.000Z");
    const corrected = await app.measurements.correct(measurement.id, { value: 12.4 });

    expect(corrected).toMatchObject({ id: measurement.id, value: 12.4, createdAt: measurement.createdAt });
    expect(await values(app, vehicle.id, "12V battery voltage")).toEqual([12.4]);
    const changes = await app.measurements.changes(measurement.id);
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ previousValue: 12.6, newValue: 12.4, changedAt: "2026-03-13T00:00:00.000Z" });
  });

  it("keeps every earlier value across several corrections, oldest first", async () => {
    const { app, measurement } = await oneReading();
    await app.measurements.correct(measurement.id, { value: 12.5 });
    await app.measurements.correct(measurement.id, { value: 12.4 });
    expect((await app.measurements.changes(measurement.id)).map((c) => [c.previousValue, c.newValue])).toEqual([
      [12.6, 12.5],
      [12.5, 12.4],
    ]);
  });

  it("corrects other fields without adding to the value history, and can clear them", async () => {
    const { app, measurement } = await oneReading();
    const updated = await app.measurements.correct(measurement.id, {
      source: "garage report",
      restState: "at_rest",
      socPercent: 70,
      temperatureC: 30,
      odometer: 12430,
      method: "multimeter",
    });
    expect(updated).toMatchObject({ source: "garage report", restState: "at_rest", socPercent: 70, odometer: 12430, method: "multimeter" });
    expect(await app.measurements.changes(measurement.id)).toEqual([]);

    const cleared = await app.measurements.correct(measurement.id, { restState: null, socPercent: null, source: null });
    expect(cleared).toMatchObject({ restState: null, socPercent: null, source: null });
  });

  it("cannot change a measurement's unit and rejects unknown fields", async () => {
    const { app, measurement } = await oneReading();
    await expect(app.measurements.correct(measurement.id, { unit: "mV" } as never)).rejects.toBeInstanceOf(ValidationError);
    await expect(app.measurements.correct(measurement.id, { value: Number.NaN })).rejects.toBeInstanceOf(ValidationError);
  });

  it("deletes a measurement recorded on its own, history included", async () => {
    const { app, vehicle, measurement } = await oneReading();
    await app.measurements.correct(measurement.id, { value: 12.4 });
    await app.measurements.remove(measurement.id);
    expect(await values(app, vehicle.id, "12V battery voltage")).toEqual([]);
    await expect(app.measurements.get(measurement.id)).rejects.toBeInstanceOf(NotFoundError);
  });

  it("directs the owner to the service record for a measurement that mirrors a detail", async () => {
    const { app, vehicle } = await setup();
    const saved = stored(await visit(app, vehicle.id, [{ key: "12V battery voltage", value: "12.6" }]));
    const mirrored = (await app.measurements.forKeyValue(saved.keyValues[0]!.id))!;

    const removal = await app.measurements.remove(mirrored.id).catch((e: unknown) => e);
    expect(removal).toBeInstanceOf(OriginOwnedError);
    expect((removal as Error).message).toMatch(/service record/);
    await expect(app.measurements.correct(mirrored.id, { value: 12.4 })).rejects.toBeInstanceOf(OriginOwnedError);
    expect(await values(app, vehicle.id, "12V battery voltage")).toEqual([12.6]);
  });

  it("refuses to move a reading to a date after a sold vehicle's closing date", async () => {
    const { app, vehicle, measurement } = await oneReading();
    stored(await app.vehicles.close(vehicle.id, { status: "sold", date: "2026-03-20" }));
    await expect(
      app.measurements.correct(measurement.id, { observedAt: "2026-04-01T10:00:00Z" }),
    ).rejects.toBeInstanceOf(RecordsClosedError);
    expect((await app.measurements.correct(measurement.id, { observedAt: "2026-03-15T10:00:00Z" })).observedAt).toBe(
      "2026-03-15T10:00:00.000Z",
    );
  });

  it("reports an unknown measurement", async () => {
    const { app } = await setup();
    await expect(app.measurements.correct("nope", { value: 1 })).rejects.toBeInstanceOf(NotFoundError);
    await expect(app.measurements.remove("nope")).rejects.toBeInstanceOf(NotFoundError);
    await expect(app.measurements.changes("nope")).rejects.toBeInstanceOf(NotFoundError);
  });
});
