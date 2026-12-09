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
import { NotFoundError, type ChargingSessionInput } from "../../src/core/index.js";
import type { App } from "../../src/app.js";
import { closeTestApps, registerVehicle, stored, testApp } from "../helpers.js";

afterEach(closeTestApps);

async function setup(overrides: Parameters<typeof registerVehicle>[1] = {}) {
  const app = await testApp();
  const vehicle = await registerVehicle(app, { ratedCapacityKwh: 50, ...overrides });
  return { app, vehicle };
}

function charge(app: App, vehicleId: string, input: Partial<ChargingSessionInput> & Pick<ChargingSessionInput, "startedAt" | "odometer">) {
  return app.charging.record(vehicleId, {
    durationMinutes: 45,
    chargerEnergyKwh: 40,
    batteryEnergyKwh: 38,
    category: "home",
    chargingType: "AC",
    ...input,
  });
}

/**
 * Two sessions 250 km apart. Both estimate a 50 kWh battery, and each delivers 80% of the
 * charger's energy to the battery. The first ends at 95% and the second starts at 25%.
 */
async function twoSessions() {
  const ctx = await setup();
  const s1 = stored(
    await charge(ctx.app, ctx.vehicle.id, {
      startedAt: "2026-03-01T18:00:00Z",
      odometer: 12000,
      chargingType: "AC",
      startSocPercent: 25,
      endSocPercent: 95,
      batteryEnergyKwh: 35,
      chargerEnergyKwh: 43.75,
    }),
  );
  const s2 = stored(
    await charge(ctx.app, ctx.vehicle.id, {
      startedAt: "2026-03-04T18:00:00Z",
      odometer: 12250,
      chargingType: "DC",
      startSocPercent: 25,
      endSocPercent: 85,
      batteryEnergyKwh: 30,
      chargerEnergyKwh: 37.5,
      peakPowerKw: 62.5,
    }),
  );
  return { ...ctx, s1, s2 };
}

describe("energy efficiency through the app (6.1, 6.1a, 6.1b)", () => {
  it("is 14 kWh/100 km between the two sessions, with 17.5 charger-side from the vehicle's median loss", async () => {
    const { app, vehicle } = await twoSessions();
    const result = await app.analytics.efficiency(vehicle.id);

    expect(result.windows).toHaveLength(1);
    const w = result.windows[0]!;
    expect(w).toMatchObject({
      distance: 250,
      sessionsWithin: 0,
      correction: "corrected",
      capacitySource: "estimates",
      chargerBasis: "vehicle_median",
    });
    expect(w.batteryPer100).toBeCloseTo(14, 6);
    expect(w.chargerPer100).toBeCloseTo(17.5, 6);
    expect(result.capacity).toEqual({ capacityWh: 50000, source: "estimates" });
    expect(result.medianChargingEfficiency).toBeCloseTo(0.8, 6);
  });

  it("works the 400 km example end to end by merging windows with a raised minimum distance", async () => {
    const { app, vehicle } = await setup();
    await app.settings.set("efficiencyMinWindowDistance", 400);

    stored(await app.measurements.weeklyCheck(vehicle.id, { recordedAt: "2026-03-01T08:00:00Z", odometer: 10000, socPercent: 80 }));
    stored(await charge(app, vehicle.id, { startedAt: "2026-03-03T18:00:00Z", odometer: 10200, chargerEnergyKwh: 60, batteryEnergyKwh: 57 }));
    stored(await app.measurements.weeklyCheck(vehicle.id, { recordedAt: "2026-03-05T08:00:00Z", odometer: 10400, socPercent: 70 }));

    const { windows } = await app.analytics.efficiency(vehicle.id);
    expect(windows).toHaveLength(1);
    expect(windows[0]).toMatchObject({ distance: 400, sessionsWithin: 1, correction: "corrected", energyUsedWh: 62000, capacitySource: "rated" });
    expect(windows[0]!.batteryPer100).toBeCloseTo(15.5, 6);
    expect(windows[0]!.chargerPer100).toBeCloseTo(16.316, 2);
  });

  it("gives a vehicle with no readings no windows", async () => {
    const { app, vehicle } = await setup();
    expect(await app.analytics.efficiency(vehicle.id)).toMatchObject({ windows: [], capacity: { capacityWh: 50000, source: "rated" } });
  });

  it("reports an unknown vehicle from every analysis", async () => {
    const { app } = await setup();
    const range = { from: "2026-01-01", to: "2026-03-31" };
    for (const call of [
      () => app.analytics.efficiency("nope"),
      () => app.analytics.capacity("nope"),
      () => app.analytics.chargingEfficiency("nope"),
      () => app.analytics.chargingPower("nope"),
      () => app.analytics.cellVoltageSpread("nope"),
      () => app.analytics.chargingCosts("nope", range),
      () => app.analytics.maintenanceCosts("nope", range),
      () => app.analytics.runningCost("nope", range),
      () => app.analytics.monthlyBreakdown("nope", range),
    ]) {
      await expect(call()).rejects.toBeInstanceOf(NotFoundError);
    }
  });
});

describe("capacity estimate, charging efficiency and power through the app (6.2, 6.2a, 6.3)", () => {
  it("estimates 50 kWh from both sessions, AC and DC together, labelled as an estimate", async () => {
    const { app, vehicle } = await twoSessions();
    const result = await app.analytics.capacity(vehicle.id);

    expect(result.kind).toBe("estimate");
    expect(result.estimates.map((e) => [e.chargingType, Math.round(e.capacityWh), e.shareOfRatedPercent])).toEqual([
      ["AC", 50000, 100],
      ["DC", 50000, 100],
    ]);
    expect(result.forCorrection).toEqual({ capacityWh: 50000, source: "estimates" });
  });

  it("keeps a small top-up out of the capacity estimate but in everything else", async () => {
    const { app, vehicle, s2 } = await twoSessions();
    stored(
      await charge(app, vehicle.id, {
        startedAt: "2026-03-07T18:00:00Z",
        odometer: 12400,
        startSocPercent: 60,
        endSocPercent: 80,
        batteryEnergyKwh: 10,
        chargerEnergyKwh: 12,
      }),
    );
    const capacity = await app.analytics.capacity(vehicle.id);
    expect(capacity.estimates).toHaveLength(2);
    expect((await app.analytics.chargingEfficiency(vehicle.id)).ac).toHaveLength(2);
    expect(s2.chargingType).toBe("DC");
  });

  it("keeps charging efficiency separate for AC and DC", async () => {
    const { app, vehicle } = await twoSessions();
    const result = await app.analytics.chargingEfficiency(vehicle.id);
    expect(result.ac.map((p) => p.efficiencyPercent)).toEqual([80]);
    expect(result.dc.map((p) => p.efficiencyPercent)).toEqual([80]);
  });

  it("derives average power from energy and duration and shows each session's state-of-charge range", async () => {
    const { app, vehicle } = await twoSessions();
    const result = await app.analytics.chargingPower(vehicle.id);

    expect(result.ac[0]?.averageKw).toBeCloseTo(58.333, 2); // 43.75 kWh over 45 minutes
    expect(result.ac[0]).toMatchObject({ peakKw: null, startSocPercent: 25, endSocPercent: 95 });
    expect(result.dc[0]?.averageKw).toBeCloseTo(50, 6);
    expect(result.dc[0]).toMatchObject({ peakKw: 62.5, startSocPercent: 25, endSocPercent: 85 });
  });
});

describe("a corrected record updates the results (6.5)", () => {
  it("changes efficiency and the capacity estimate when a session's state of charge is corrected", async () => {
    const { app, vehicle, s2 } = await twoSessions();
    expect((await app.analytics.efficiency(vehicle.id)).windows[0]!.batteryPer100).toBeCloseTo(14, 6);

    stored(await app.charging.update(s2.id, { startSocPercent: 35 }));

    // The second session now covers 35% to 85%, so it estimates 60 kWh; the median of 50 and 60 is 55,
    // and the window used (95% - 35%) of 55 kWh = 33 kWh over 250 km.
    const capacity = await app.analytics.capacity(vehicle.id);
    expect(capacity.estimates.map((e) => Math.round(e.capacityWh))).toEqual([50000, 60000]);
    const { windows } = await app.analytics.efficiency(vehicle.id);
    expect(windows[0]!.energyUsedWh).toBeCloseTo(33000, 6);
    expect(windows[0]!.batteryPer100).toBeCloseTo(13.2, 6);
  });

  it("changes charging efficiency and power when the energy is corrected", async () => {
    const { app, vehicle, s1 } = await twoSessions();
    stored(await app.charging.update(s1.id, { chargerEnergyKwh: 35 }));

    expect((await app.analytics.chargingEfficiency(vehicle.id)).ac[0]?.efficiencyPercent).toBeCloseTo(100, 6);
    expect((await app.analytics.chargingPower(vehicle.id)).ac[0]?.averageKw).toBeCloseTo(46.667, 2);
  });

  it("changes efficiency when an odometer reading is corrected", async () => {
    const { app, vehicle, s2 } = await twoSessions();
    stored(await app.charging.update(s2.id, { odometer: 12500 }));
    const { windows } = await app.analytics.efficiency(vehicle.id);
    expect(windows[0]).toMatchObject({ distance: 500 });
    expect(windows[0]!.batteryPer100).toBeCloseTo(7, 6);
  });

  it("drops a deleted session from every analysis", async () => {
    const { app, vehicle, s2 } = await twoSessions();
    await app.charging.delete(s2.id);
    expect((await app.analytics.efficiency(vehicle.id)).windows).toEqual([]);
    expect((await app.analytics.capacity(vehicle.id)).estimates).toHaveLength(1);
    expect((await app.analytics.chargingPower(vehicle.id)).dc).toEqual([]);
  });
});

describe("cell voltage spread through the app (6.3a)", () => {
  async function withVisits() {
    const ctx = await twoSessions();
    const visit = (date: string, odometer: number, socPercent: number, keyValues: Array<{ key: string; value: string; unit: string }>) =>
      ctx.app.serviceRecords.record(ctx.vehicle.id, { date, odometer, provider: "Station X", workTypes: ["service"], socPercent, keyValues });
    return { ...ctx, visit };
  }

  it("is 0.007 V at 80% for 3.912 V maximum and 3.905 V minimum, taken from the garage report", async () => {
    const { app, vehicle, visit } = await withVisits();
    const saved = stored(
      await visit("2026-03-10", 12400, 80, [
        { key: "Min Battery Cell Voltage", value: "3.905", unit: "V" },
        { key: "Max cell voltage", value: "3.912", unit: "V" },
      ]),
    );

    const [point] = await app.analytics.cellVoltageSpread(vehicle.id);
    expect(point?.spreadVolts).toBeCloseTo(0.007, 6);
    expect(point).toMatchObject({ socPercent: 80, odometer: 12400, serviceRecordId: saved.id, notComparableWithPrevious: false });
  });

  it("gives no spread for a service with only one of the two values", async () => {
    const { app, vehicle, visit } = await withVisits();
    stored(await visit("2026-03-10", 12400, 80, [{ key: "Max cell voltage", value: "3.912", unit: "V" }]));
    expect(await app.analytics.cellVoltageSpread(vehicle.id)).toEqual([]);
  });

  it("marks a later spread as not comparable when the state of charge is far from the earlier one", async () => {
    const { app, vehicle, visit } = await withVisits();
    stored(await visit("2026-03-10", 12400, 80, [{ key: "min cell voltage", value: "3.905", unit: "V" }, { key: "max cell voltage", value: "3.912", unit: "V" }]));
    stored(await visit("2026-04-10", 13000, 60, [{ key: "min cell voltage", value: "3.900", unit: "V" }, { key: "max cell voltage", value: "3.911", unit: "V" }]));
    stored(await visit("2026-05-10", 13600, 65, [{ key: "min cell voltage", value: "3.901", unit: "V" }, { key: "max cell voltage", value: "3.910", unit: "V" }]));

    const points = await app.analytics.cellVoltageSpread(vehicle.id);
    expect(points.map((p) => [p.socPercent, p.notComparableWithPrevious])).toEqual([
      [80, false],
      [60, true],
      [65, false],
    ]);
  });

  it("updates when the garage value is corrected on the service record", async () => {
    const { app, vehicle, visit } = await withVisits();
    const saved = stored(await visit("2026-03-10", 12400, 80, [{ key: "min cell voltage", value: "3.905", unit: "V" }, { key: "max cell voltage", value: "3.912", unit: "V" }]));
    const maxDetail = saved.keyValues.find((kv) => kv.key === "max cell voltage")!;
    await app.serviceRecords.keyValues.update(maxDetail.id, { value: "3.920" });
    expect((await app.analytics.cellVoltageSpread(vehicle.id))[0]?.spreadVolts).toBeCloseTo(0.015, 6);
  });
});

describe("derived metrics are chartable like any metric (6.6)", () => {
  it("serves efficiency, capacity, charging efficiency, power and spread through metric history", async () => {
    const { app, vehicle } = await twoSessions();
    stored(
      await app.serviceRecords.record(vehicle.id, {
        date: "2026-03-10",
        odometer: 12400,
        provider: "Station X",
        workTypes: ["service"],
        socPercent: 80,
        keyValues: [
          { key: "min cell voltage", value: "3.905", unit: "V" },
          { key: "max cell voltage", value: "3.912", unit: "V" },
        ],
      }),
    );

    const history = (metric: string) => app.metrics.history(vehicle.id, metric);

    const battery = await history("energy efficiency (battery-side)");
    expect(battery).toMatchObject({ computed: true, unit: "kWh/100 km" });
    // Two windows: between the sessions, and from the second session to the service visit, whose
    // reading carries the 80% state of charge: 5% of 50 kWh over 150 km is about 1.67 kWh/100 km.
    expect(battery.points).toHaveLength(2);
    expect(battery.points[1]).toMatchObject({ observedAt: "2026-03-10T12:00:00.000Z", odometer: 12400, method: "corrected", socWindow: { start: 85, end: 80 } });
    expect(battery.points[1]!.value).toBeCloseTo(1.6667, 3);
    expect(battery.points[0]).toMatchObject({
      observedAt: "2026-03-04T18:00:00.000Z",
      odometer: 12250,
      method: "corrected",
      socWindow: { start: 95, end: 25 },
      measurementId: null,
    });
    expect(battery.points[0]!.value).toBeCloseTo(14, 6);

    const charger = await history("energy efficiency (charger-side)");
    expect(charger.points[0]!.value).toBeCloseTo(17.5, 6);
    expect(charger.points[0]!.method).toMatch(/vehicle's median/);

    const capacity = await history("battery capacity estimate");
    expect(capacity.unit).toBe("kWh");
    expect(capacity.points.map((p) => Math.round(p.value * 10) / 10)).toEqual([50, 50]);
    expect(capacity.points[0]).toMatchObject({ method: "estimate from the displayed state of charge", detail: { shareOfRatedPercent: 100, chargingType: "AC" } });

    expect((await history("charging efficiency (AC)")).points.map((p) => p.value)).toEqual([80]);
    expect((await history("charging efficiency (DC)")).points.map((p) => p.value)).toEqual([80]);
    expect((await history("charging efficiency (DC)")).unit).toBe("%");

    expect((await history("average charging power (AC)")).points[0]!.value).toBeCloseTo(58.333, 2);
    expect((await history("average charging power (DC)")).points[0]!.value).toBeCloseTo(50, 6);
    expect((await history("peak charging power (DC)")).points.map((p) => p.value)).toEqual([62.5]);
    expect((await history("peak charging power (AC)")).points).toEqual([]);
    expect((await history("average charging power (DC)")).points[0]!.socWindow).toEqual({ start: 25, end: 85 });

    const spread = await history("cell voltage spread");
    expect(spread.points).toHaveLength(1);
    expect(spread.points[0]!.value).toBeCloseTo(0.007, 6);
    expect(spread.points[0]).toMatchObject({ socPercent: 80, notComparableWithPrevious: false });
  });

  it("updates a derived metric's history when an underlying record is corrected", async () => {
    const { app, vehicle, s1, s2 } = await twoSessions();
    const before = (await app.metrics.history(vehicle.id, "energy efficiency (battery-side)")).points[0]!.value;
    stored(await app.charging.update(s2.id, { startSocPercent: 35 }));
    const after = (await app.metrics.history(vehicle.id, "energy efficiency (battery-side)")).points[0]!.value;
    expect(before).toBeCloseTo(14, 6);
    expect(after).toBeCloseTo(13.2, 6);

    stored(await app.charging.update(s1.id, { chargerEnergyKwh: 35 }));
    expect((await app.metrics.history(vehicle.id, "charging efficiency (AC)")).points[0]!.value).toBeCloseTo(100, 6);
  });

  it("filters a derived history by date like any other", async () => {
    const { app, vehicle } = await twoSessions();
    const recent = await app.metrics.history(vehicle.id, "battery capacity estimate", { from: "2026-03-02T00:00:00Z" });
    expect(recent.points).toHaveLength(1);
  });

  it("labels a distance-based derived metric in the vehicle's own unit", async () => {
    const { app } = await setup();
    const miles = await registerVehicle(app, { name: "US EV", distanceUnit: "mi" });
    expect((await app.metrics.history(miles.id, "energy efficiency (charger-side)")).unit).toBe("kWh/100 mi");
  });

  it("refuses to record a measurement against any derived metric", async () => {
    const { app, vehicle } = await setup();
    await expect(
      app.measurements.record(vehicle.id, { metric: "battery capacity estimate", observedAt: "2026-03-01T10:00:00Z", value: 50 }),
    ).rejects.toThrow(/computed/);
  });
});

describe("cost reports and the monthly breakdown through the app (6.4, 6.4a, 6.4b, 6.4c)", () => {
  /** Three sessions and three services over three months; one of each has no cost, and one service is free. */
  async function costData() {
    const ctx = await setup();
    const { app, vehicle } = ctx;
    stored(await charge(app, vehicle.id, { startedAt: "2026-01-15T10:00:00Z", odometer: 10000, chargerEnergyKwh: 40, batteryEnergyKwh: 38, cost: { amount: 4000, currency: "LKR" } }));
    stored(await charge(app, vehicle.id, { startedAt: "2026-02-10T10:00:00Z", odometer: 10250, chargerEnergyKwh: 35, batteryEnergyKwh: 33 }));
    stored(await charge(app, vehicle.id, { startedAt: "2026-03-05T10:00:00Z", odometer: 10500, chargerEnergyKwh: 30, batteryEnergyKwh: 28, cost: { amount: 3000, currency: "LKR" } }));
    const service = (date: string, odometer: number, cost?: { amount: number; currency: string }) =>
      app.serviceRecords.record(vehicle.id, { date, odometer, provider: "Station X", workTypes: ["service"], ...(cost ? { cost } : {}) });
    stored(await service("2026-01-20", 10050, { amount: 18500, currency: "LKR" }));
    stored(await service("2026-02-20", 10300, { amount: 0, currency: "LKR" }));
    stored(await service("2026-03-10", 10550));
    return ctx;
  }
  const range = { from: "2026-01-01", to: "2026-03-31" };

  it("totals charging cost, says one session had no cost, and gives cost per distance and per kWh", async () => {
    const { app, vehicle } = await costData();
    const report = await app.analytics.chargingCosts(vehicle.id, range);

    expect(report).toMatchObject({ sessions: 3, sessionsWithCost: 2, sessionsWithoutCost: 1, distance: 550, distanceUnit: "km" });
    expect(report.byCurrency).toHaveLength(1);
    expect(report.byCurrency[0]).toMatchObject({ currency: "LKR", totalMinor: 700000, costPerKwhMinor: 10000 });
    expect(report.byCurrency[0]!.costPerDistanceMinor).toBeCloseTo(1272.727, 2);
  });

  it("totals maintenance, counting the free service and excluding the one with no cost", async () => {
    const { app, vehicle } = await costData();
    const report = await app.analytics.maintenanceCosts(vehicle.id, range);
    expect(report).toMatchObject({ services: 3, paid: 1, free: 1, notRecorded: 1 });
    expect(report.byCurrency).toEqual([{ currency: "LKR", totalMinor: 1850000 }]);
  });

  it("combines them per distance unit and states that it covers charging and maintenance only", async () => {
    const { app, vehicle } = await costData();
    const report = await app.analytics.runningCost(vehicle.id, range);

    expect(report.statement).toMatch(/charging and maintenance costs only/);
    expect(report).toMatchObject({ sessionsWithoutCost: 1, servicesWithoutCost: 1, distance: 550 });
    expect(report.byCurrency[0]).toMatchObject({ totalMinor: 2550000, chargingMinor: 700000, maintenanceMinor: 1850000 });
    expect(report.byCurrency[0]!.costPerDistanceMinor).toBeCloseTo(4636.36, 1);
  });

  it("shows six monthly rows with absent values for months with nothing in them", async () => {
    const { app, vehicle } = await costData();
    const result = await app.analytics.monthlyBreakdown(vehicle.id, { from: "2025-10-01", to: "2026-03-31" });

    expect(result.distanceUnit).toBe("km");
    expect(result.rows.map((r) => r.month)).toEqual(["2025-10", "2025-11", "2025-12", "2026-01", "2026-02", "2026-03"]);
    for (const row of result.rows.slice(0, 3)) {
      expect(row).toEqual({
        month: row.month,
        distance: null,
        chargedBatteryWh: null,
        chargedChargerWh: null,
        chargingCost: null,
        maintenanceCost: null,
        efficiency: null,
      });
    }
    const [jan, feb, mar] = result.rows.slice(3);
    expect(jan).toMatchObject({ distance: 50, chargedChargerWh: 40000, chargingCost: [{ currency: "LKR", totalMinor: 400000 }], maintenanceCost: [{ currency: "LKR", totalMinor: 1850000 }] });
    // February: a session with no cost (absent, not zero) and a free service (a real zero).
    expect(feb).toMatchObject({ distance: 250, chargedChargerWh: 35000, chargingCost: null, maintenanceCost: [{ currency: "LKR", totalMinor: 0 }] });
    expect(mar).toMatchObject({ distance: 250, chargedChargerWh: 30000, chargingCost: [{ currency: "LKR", totalMinor: 300000 }], maintenanceCost: null });
  });

  it("includes efficiency for the month a window ends in", async () => {
    const { app, vehicle } = await twoSessions();
    const result = await app.analytics.monthlyBreakdown(vehicle.id, { from: "2026-02-01", to: "2026-03-31" });
    expect(result.rows[0]!.efficiency).toBeNull();
    expect(result.rows[1]!.efficiency).toMatchObject({ windows: 1, uncorrectedWindows: 0 });
    expect(result.rows[1]!.efficiency!.batteryPer100).toBeCloseTo(14, 6);
    expect(result.rows[1]!.efficiency!.chargerPer100).toBeCloseTo(17.5, 6);
  });

  it("keeps a month's cost report correct when a session's cost is corrected", async () => {
    const { app, vehicle } = await costData();
    const [jan] = (await app.charging.list(vehicle.id, { to: "2026-01-31T23:59:59Z" }));
    stored(await app.charging.update(jan!.id, { cost: { amount: 5000, currency: "LKR" } }));
    expect((await app.analytics.chargingCosts(vehicle.id, range)).byCurrency[0]!.totalMinor).toBe(800000);
  });
});
