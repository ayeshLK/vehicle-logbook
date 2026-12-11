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
import { chargeEndedAt, latestBatteryLevel } from "../../src/core/index.js";
import { closeTestApps, registerVehicle, stored, testApp } from "../helpers.js";

afterEach(closeTestApps);

const reading = (id: string, recordedAt: string, socPercent: number | null) => ({ id, recordedAt, socPercent });
const charge = (id: string, startedAt: string, durationMinutes: number, endSocPercent: number | null) => ({ id, startedAt, durationMinutes, endSocPercent });

describe("the latest known battery level", () => {
  it("counts a charge from when it ended: its start plus its duration", () => {
    expect(chargeEndedAt({ startedAt: "2026-03-02T18:00:00.000Z", durationMinutes: 90 })).toBe("2026-03-02T19:30:00.000Z");
  });

  it("takes a charge that ended after the last check", () => {
    const level = latestBatteryLevel([reading("r1", "2026-03-01T08:00:00Z", 56)], [charge("c1", "2026-03-02T18:00:00Z", 90, 80)]);
    expect(level).toEqual({ percent: 80, at: "2026-03-02T19:30:00.000Z", source: "charging_session", originId: "c1" });
  });

  it("takes a check that is newer than the last charge", () => {
    const level = latestBatteryLevel([reading("r1", "2026-03-03T08:00:00Z", 71)], [charge("c1", "2026-03-02T18:00:00Z", 90, 80)]);
    expect(level).toEqual({ percent: 71, at: "2026-03-03T08:00:00.000Z", source: "reading", originId: "r1" });
  });

  it("dates a charge by its end, so a check taken while it was still charging is older", () => {
    // Charge 18:00 to 19:30; a check at 19:00 is before the charge ended.
    expect(latestBatteryLevel([reading("r1", "2026-03-02T19:00:00Z", 60)], [charge("c1", "2026-03-02T18:00:00Z", 90, 80)])?.percent).toBe(80);
  });

  it("skips a charge with no level after charging, and a reading with none", () => {
    const level = latestBatteryLevel(
      [reading("r1", "2026-03-01T08:00:00Z", 56), reading("r2", "2026-03-05T08:00:00Z", null)],
      [charge("c1", "2026-03-02T18:00:00Z", 90, null)],
    );
    expect(level).toMatchObject({ percent: 56, source: "reading", originId: "r1" });
  });

  it("is null when nothing carries a level", () => {
    expect(latestBatteryLevel([reading("r1", "2026-03-01T08:00:00Z", null)], [charge("c1", "2026-03-02T18:00:00Z", 90, null)])).toBeNull();
    expect(latestBatteryLevel([], [])).toBeNull();
  });

  it("lets a reading win an exact tie, being a direct observation", () => {
    const level = latestBatteryLevel([reading("r1", "2026-03-02T19:30:00Z", 79)], [charge("c1", "2026-03-02T18:00:00Z", 90, 80)]);
    expect(level).toMatchObject({ percent: 79, source: "reading" });
  });
});

describe("the latest battery level from the database", () => {
  const session = {
    startedAt: "2026-03-02T18:00:00Z",
    durationMinutes: 90,
    chargerEnergyKwh: 30,
    odometer: 12430,
    category: "home" as const,
    chargingType: "AC" as const,
    startSocPercent: 30,
    endSocPercent: 80,
  };

  it("shows a charge's end level after a weekly check, and follows an edit of it", async () => {
    const app = await testApp();
    const vehicle = await registerVehicle(app, { ratedCapacityKwh: 60.5 });
    stored(await app.odometer.record(vehicle.id, { recordedAt: "2026-03-01T08:00:00Z", value: 12400, socPercent: 56 }));
    expect(await app.odometer.latestBatteryLevel(vehicle.id)).toMatchObject({ percent: 56, source: "reading" });

    const charged = stored(await app.charging.record(vehicle.id, session));
    expect(await app.odometer.latestBatteryLevel(vehicle.id)).toEqual({ percent: 80, at: "2026-03-02T19:30:00.000Z", source: "charging_session", originId: charged.id });

    stored(await app.charging.update(charged.id, { endSocPercent: 75 }));
    expect(await app.odometer.latestBatteryLevel(vehicle.id)).toMatchObject({ percent: 75 });

    stored(await app.odometer.record(vehicle.id, { recordedAt: "2026-03-03T08:00:00Z", value: 12480, socPercent: 71 }));
    expect(await app.odometer.latestBatteryLevel(vehicle.id)).toMatchObject({ percent: 71, source: "reading" });
  });

  it("changes nothing the analytics compute", async () => {
    const app = await testApp();
    const vehicle = await registerVehicle(app, { ratedCapacityKwh: 60.5 });
    stored(await app.odometer.record(vehicle.id, { recordedAt: "2026-03-01T08:00:00Z", value: 12400, socPercent: 56 }));
    stored(await app.charging.record(vehicle.id, session));
    stored(await app.odometer.record(vehicle.id, { recordedAt: "2026-03-10T08:00:00Z", value: 12900, socPercent: 40 }));
    const before = JSON.stringify(await app.analytics.efficiency(vehicle.id));
    await app.odometer.latestBatteryLevel(vehicle.id);
    expect(JSON.stringify(await app.analytics.efficiency(vehicle.id))).toBe(before);
    expect(await app.odometer.history(vehicle.id)).toHaveLength(3);
  });

  it("is null for a vehicle with no levels, and refuses an unknown vehicle", async () => {
    const app = await testApp();
    const vehicle = await registerVehicle(app);
    expect(await app.odometer.latestBatteryLevel(vehicle.id)).toBeNull();
    await expect(app.odometer.latestBatteryLevel("nope")).rejects.toThrow();
  });
});
