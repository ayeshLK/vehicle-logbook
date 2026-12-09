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
import { ValidationError } from "../../src/core/index.js";
import type { ChargingSessionInput } from "../../src/core/charging.js";
import { closeTestApps, registerVehicle, stored, testApp } from "../helpers.js";

afterEach(closeTestApps);

// A car that shows only the battery percentage: the energy into the battery is not known.
const onlyLevels: ChargingSessionInput = {
  startedAt: "2026-03-02T18:00:00Z",
  durationMinutes: 90,
  chargerEnergyKwh: 30,
  odometer: 12430,
  category: "home",
  chargingType: "AC",
  startSocPercent: 30,
  endSocPercent: 80,
};

async function setup(capacityKwh: number | null = 60.5) {
  const app = await testApp();
  const vehicle = await registerVehicle(app, capacityKwh === null ? {} : { ratedCapacityKwh: capacityKwh });
  return { app, vehicle };
}

async function issuesOf(promise: Promise<unknown>) {
  const error = await promise.then(() => null, (e: unknown) => e);
  expect(error).toBeInstanceOf(ValidationError);
  return (error as ValidationError).issues;
}

describe("a charge logged from the battery levels only", () => {
  it("works out the energy into the battery from the level change and the rated capacity, and says so", async () => {
    const { app, vehicle } = await setup();
    const session = stored(await app.charging.record(vehicle.id, onlyLevels));
    // 50 points of a 60.5 kWh battery
    expect(session).toMatchObject({ batteryEnergyWh: 30250, batteryEnergyBasis: "from_battery_level", chargerEnergyWh: 30000, confirmedDespiteWarning: false });
  });

  it("keeps a measured figure as measured when both are given", async () => {
    const { app, vehicle } = await setup();
    const session = stored(await app.charging.record(vehicle.id, { ...onlyLevels, batteryEnergyKwh: 26.5 }));
    expect(session).toMatchObject({ batteryEnergyWh: 26500, batteryEnergyBasis: "measured" });
  });

  it("needs both battery levels, a rise in level, and a rated capacity, and says what is missing", async () => {
    const { app, vehicle } = await setup();
    const { startSocPercent: _s, endSocPercent: _e, ...noLevels } = onlyLevels;
    expect((await issuesOf(app.charging.record(vehicle.id, noLevels))).map((i) => i.field)).toEqual(["startSocPercent", "endSocPercent"]);
    expect((await issuesOf(app.charging.record(vehicle.id, { ...onlyLevels, endSocPercent: 30 })))[0]).toMatchObject({ field: "endSocPercent", message: expect.stringMatching(/higher than before/) });

    const bare = await setup(null);
    const issues = await issuesOf(bare.app.charging.record(bare.vehicle.id, onlyLevels));
    expect(issues[0]).toMatchObject({ field: "batteryEnergyKwh", message: expect.stringMatching(/rated capacity/) });
    expect(await bare.app.charging.list(bare.vehicle.id)).toEqual([]);
  });

  it("does not raise the battery-above-charger warning for worked-out energy that is only slightly above the charger's", async () => {
    const { app, vehicle } = await setup();
    // 30.25 kWh from the levels against 30 kWh from the charger: within the rounding of the displayed percentage.
    const result = await app.charging.record(vehicle.id, onlyLevels);
    expect(result.status).toBe("stored");
  });

  it("warns when the levels imply clearly more energy than the charger delivered, or an implausible loss", async () => {
    const { app, vehicle } = await setup();
    const tooMuch = await app.charging.record(vehicle.id, { ...onlyLevels, chargerEnergyKwh: 20, startSocPercent: 20, endSocPercent: 90 });
    expect(tooMuch).toMatchObject({ status: "needs_confirmation", warnings: [expect.objectContaining({ code: "battery_level_change_exceeds_charger" })] });

    const tooLittle = await app.charging.record(vehicle.id, { ...onlyLevels, startedAt: "2026-03-03T18:00:00Z", odometer: 12500, chargerEnergyKwh: 40, startSocPercent: 50, endSocPercent: 60 });
    expect(tooLittle).toMatchObject({ status: "needs_confirmation", warnings: [expect.objectContaining({ code: "charging_loss_implausible" })] });
    expect(await app.charging.list(vehicle.id)).toEqual([]);
  });

  it("works the energy out again when the levels are corrected, and switches to measured when a figure is given", async () => {
    const { app, vehicle } = await setup();
    const session = stored(await app.charging.record(vehicle.id, onlyLevels));

    const relevelled = stored(await app.charging.update(session.id, { endSocPercent: 70 }));
    expect(relevelled).toMatchObject({ batteryEnergyWh: 24200, batteryEnergyBasis: "from_battery_level" });

    const measured = stored(await app.charging.update(session.id, { batteryEnergyKwh: 25.5 }));
    expect(measured).toMatchObject({ batteryEnergyWh: 25500, batteryEnergyBasis: "measured" });
    // A measured figure stays put when only the levels change.
    expect(stored(await app.charging.update(session.id, { endSocPercent: 75 })).batteryEnergyWh).toBe(25500);

    const back = stored(await app.charging.update(session.id, { batteryEnergyKwh: null }));
    expect(back).toMatchObject({ batteryEnergyWh: 27225, batteryEnergyBasis: "from_battery_level" });
  });
});

describe("analytics with levels-only charges", () => {
  async function withCharges() {
    const { app, vehicle } = await setup();
    for (let i = 0; i < 4; i++) {
      stored(
        await app.charging.record(vehicle.id, {
          ...onlyLevels,
          startedAt: `2026-03-0${i + 2}T18:00:00Z`,
          odometer: 12430 + i * 300,
          startSocPercent: 30,
          endSocPercent: 80,
          chargerEnergyKwh: 31 + i * 0.3, // the charger needs a little more each time: the battery holds a little less
        }),
      );
    }
    return { app, vehicle };
  }

  it("does not make a capacity estimate or a charging efficiency from worked-out energy (that would be circular)", async () => {
    const { app, vehicle } = await withCharges();
    expect((await app.analytics.capacity(vehicle.id)).estimates).toEqual([]);
    expect((await app.analytics.capacity(vehicle.id)).forCorrection).toMatchObject({ source: "rated" });
    expect(await app.analytics.chargingEfficiency(vehicle.id)).toEqual({ ac: [], dc: [] });
    expect((await app.analytics.efficiency(vehicle.id)).medianChargingEfficiency).toBeNull();
  });

  it("still gives efficiency windows, using the rated capacity, because they depend only on the battery levels", async () => {
    const { app, vehicle } = await withCharges();
    const windows = (await app.analytics.efficiency(vehicle.id)).windows;
    expect(windows.length).toBeGreaterThan(0);
    expect(windows.every((w) => w.correction === "corrected" && w.capacitySource === "rated")).toBe(true);
  });

  it("offers charger energy per 1% of battery as the health indicator that needs only percentages", async () => {
    const { app, vehicle } = await withCharges();
    const points = await app.analytics.chargerEnergyPerPoint(vehicle.id);
    expect(points.map((p) => Math.round(p.kwhPerPoint * 1000) / 1000)).toEqual([0.62, 0.626, 0.632, 0.638]);

    const history = await app.metrics.history(vehicle.id, "charger energy per 1% of battery (AC)");
    expect(history).toMatchObject({ unit: "kWh/%", computed: true });
    expect(history.points).toHaveLength(4);
    expect(history.points[3]!.value).toBeGreaterThan(history.points[0]!.value); // rising: the battery is taking more per point
    expect((await app.metrics.history(vehicle.id, "charger energy per 1% of battery (DC)")).points).toEqual([]);
  });

  it("ignores charges whose level change is below the minimum", async () => {
    const { app, vehicle } = await setup();
    stored(await app.charging.record(vehicle.id, { ...onlyLevels, startSocPercent: 70, endSocPercent: 80, chargerEnergyKwh: 6.5 }));
    expect(await app.analytics.chargerEnergyPerPoint(vehicle.id)).toEqual([]);
  });
});
