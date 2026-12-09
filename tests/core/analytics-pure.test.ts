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

import { describe, expect, it } from "vitest";
import {
  capacityForCorrection,
  chargingCostReport,
  computeCapacityEstimates,
  computeCellSpread,
  computeChargingEfficiency,
  computeEfficiencyWindows,
  computePowerPoints,
  distanceInRange,
  lastMonths,
  maintenanceCostReport,
  median,
  medianChargingEfficiency,
  monthlyBreakdown,
  monthsBetween,
  runningCostReport,
  type ChargingSession,
  type EfficiencyWindow,
  type Measurement,
  type OdometerReading,
  type ServiceRecordHead,
} from "../../src/core/index.js";

const STAMP = "2026-01-01T00:00:00.000Z";

function session(o: Partial<ChargingSession> & { id: string }): ChargingSession {
  return {
    vehicleId: "v",
    startedAt: "2026-03-01T10:00:00.000Z",
    durationMinutes: 60,
    chargerEnergyWh: 40000,
    batteryEnergyWh: 38000,
    batteryEnergyBasis: "measured",
    odometer: 0,
    category: "home",
    chargingType: "AC",
    sourceId: null,
    sourceName: null,
    costMinor: null,
    currency: null,
    peakPowerW: null,
    startSocPercent: null,
    endSocPercent: null,
    temperatureC: null,
    confirmedDespiteWarning: false,
    createdAt: STAMP,
    updatedAt: STAMP,
    ...o,
  };
}

function reading(o: Partial<OdometerReading> & { id: string; recordedAt: string; value: number }): OdometerReading {
  return {
    vehicleId: "v",
    socPercent: null,
    origin: "manual",
    originId: null,
    confirmedDespiteWarning: false,
    createdAt: STAMP,
    updatedAt: STAMP,
    ...o,
  };
}

function head(o: Partial<ServiceRecordHead> & { id: string; date: string }): ServiceRecordHead {
  return {
    vehicleId: "v",
    provider: "Station X",
    jobNumber: null,
    serviceAdvisor: null,
    technician: null,
    reportVin: null,
    socPercent: null,
    notes: null,
    costMinor: null,
    currency: null,
    confirmedDespiteWarning: false,
    createdAt: STAMP,
    updatedAt: STAMP,
    odometer: 0,
    ...o,
  };
}

const settings = { efficiencyMinWindowDistance: 50, capacityMinSocChangePoints: 30, capacityEstimatesForCorrection: 5 };
const rated50 = { ratedCapacityWh: 50000 };

describe("median", () => {
  it("handles empty, odd and even lists", () => {
    expect(median([])).toBeNull();
    expect(median([3])).toBe(3);
    expect(median([5, 1, 3])).toBe(3);
    expect(median([4, 1, 3, 2])).toBe(2.5);
  });
});

describe("battery capacity estimate (6.2)", () => {
  it("estimates about 50.5 kWh from 37.9 kWh added from 25% to 100%", () => {
    const [estimate] = computeCapacityEstimates(
      [session({ id: "s", batteryEnergyWh: 37900, startSocPercent: 25, endSocPercent: 100 })],
      { ratedCapacityWh: null },
      30,
    );
    expect(estimate?.capacityWh).toBeCloseTo(50533.33, 1);
    expect(estimate?.shareOfRatedPercent).toBeNull();
  });

  it("shows the estimate as about 97% of a 51 kWh rated capacity", () => {
    const [estimate] = computeCapacityEstimates(
      [session({ id: "s", batteryEnergyWh: 37125, startSocPercent: 25, endSocPercent: 100 })],
      { ratedCapacityWh: 51000 },
      30,
    );
    expect(estimate?.capacityWh).toBeCloseTo(49500, 5);
    expect(estimate?.shareOfRatedPercent).toBeCloseTo(97.06, 1);
  });

  it("puts AC and DC sessions in one series, because it uses battery-side energy", () => {
    const estimates = computeCapacityEstimates(
      [
        session({ id: "ac", chargingType: "AC", batteryEnergyWh: 30000, startSocPercent: 20, endSocPercent: 80 }),
        session({ id: "dc", chargingType: "DC", batteryEnergyWh: 30000, startSocPercent: 20, endSocPercent: 80, startedAt: "2026-03-02T10:00:00.000Z" }),
      ],
      rated50,
      30,
    );
    expect(estimates.map((e) => [e.sessionId, e.chargingType])).toEqual([
      ["ac", "AC"],
      ["dc", "DC"],
    ]);
  });

  it("leaves out a small top-up, but keeps one at exactly the minimum", () => {
    const sessions = [
      session({ id: "small", batteryEnergyWh: 10000, startSocPercent: 60, endSocPercent: 80 }),
      session({ id: "exact", batteryEnergyWh: 15000, startSocPercent: 50, endSocPercent: 80, startedAt: "2026-03-02T10:00:00.000Z" }),
    ];
    expect(computeCapacityEstimates(sessions, rated50, 30).map((e) => e.sessionId)).toEqual(["exact"]);
  });

  it("skips sessions without both states of charge, without a rise, or without energy", () => {
    const sessions = [
      session({ id: "a", batteryEnergyWh: 30000, startSocPercent: 20 }),
      session({ id: "b", batteryEnergyWh: 30000, endSocPercent: 80 }),
      session({ id: "c", batteryEnergyWh: 30000, startSocPercent: 80, endSocPercent: 20 }),
      session({ id: "d", batteryEnergyWh: 0, startSocPercent: 20, endSocPercent: 80 }),
    ];
    expect(computeCapacityEstimates(sessions, rated50, 30)).toEqual([]);
  });

  it("uses the median of the last five estimates for the efficiency correction", () => {
    const sessions = [49800, 50200, 50000, 49500, 50400].map((capacity, i) =>
      session({
        id: `s${i}`,
        startedAt: `2026-02-0${i + 1}T10:00:00.000Z`,
        batteryEnergyWh: capacity * 0.6,
        startSocPercent: 20,
        endSocPercent: 80,
      }),
    );
    const estimates = computeCapacityEstimates(sessions, { ratedCapacityWh: 60000 }, 30);
    expect(capacityForCorrection(estimates, { ratedCapacityWh: 60000 }, 5)).toEqual({
      capacityWh: 50000,
      source: "estimates",
    });
  });

  it("looks only at the latest estimates, falls back to the rated capacity, then to nothing", () => {
    const old = session({ id: "old", startedAt: "2026-01-01T10:00:00.000Z", batteryEnergyWh: 36000, startSocPercent: 20, endSocPercent: 80 });
    const recent = [1, 2, 3].map((n) =>
      session({ id: `r${n}`, startedAt: `2026-02-0${n}T10:00:00.000Z`, batteryEnergyWh: 30000, startSocPercent: 20, endSocPercent: 80 }),
    );
    const estimates = computeCapacityEstimates([old, ...recent], rated50, 30);
    // The 60 kWh estimate from January is outside the latest three, so it cannot pull the median up.
    expect(capacityForCorrection(estimates, rated50, 3)?.capacityWh).toBe(50000);

    expect(capacityForCorrection([], { ratedCapacityWh: 51000 }, 5)).toEqual({ capacityWh: 51000, source: "rated" });
    expect(capacityForCorrection([], { ratedCapacityWh: null }, 5)).toBeNull();
  });
});

describe("charging efficiency (6.2a)", () => {
  it("is about 98.4% for 37.9 kWh in from 38.5 kWh out", () => {
    const [point] = computeChargingEfficiency([session({ id: "s", chargerEnergyWh: 38500, batteryEnergyWh: 37900 })]);
    expect(point?.efficiencyPercent).toBeCloseTo(98.44, 1);
  });

  it("keeps the charging type so AC and DC can be trended apart, and skips a session with no charger energy", () => {
    const points = computeChargingEfficiency([
      session({ id: "ac", chargingType: "AC", chargerEnergyWh: 40000, batteryEnergyWh: 36000 }),
      session({ id: "dc", chargingType: "DC", chargerEnergyWh: 40000, batteryEnergyWh: 39200, startedAt: "2026-03-02T10:00:00.000Z" }),
      session({ id: "zero", chargerEnergyWh: 0, batteryEnergyWh: 0, startedAt: "2026-03-03T10:00:00.000Z" }),
    ]);
    expect(points.map((p) => [p.sessionId, p.chargingType, Math.round(p.efficiencyPercent)])).toEqual([
      ["ac", "AC", 90],
      ["dc", "DC", 98],
    ]);
  });

  it("finds the vehicle's median ratio", () => {
    expect(medianChargingEfficiency([])).toBeNull();
    expect(
      medianChargingEfficiency([
        session({ id: "a", chargerEnergyWh: 100, batteryEnergyWh: 80 }),
        session({ id: "b", chargerEnergyWh: 100, batteryEnergyWh: 90 }),
        session({ id: "c", chargerEnergyWh: 100, batteryEnergyWh: 100 }),
      ]),
    ).toBeCloseTo(0.9, 5);
  });
});

describe("charging power (6.3)", () => {
  it("derives about 51.3 kW from 38.5 kWh over 45 minutes", () => {
    const [point] = computePowerPoints([session({ id: "s", chargerEnergyWh: 38500, durationMinutes: 45 })]);
    expect(point?.averageKw).toBeCloseTo(51.333, 2);
    expect(point?.peakKw).toBeNull();
  });

  it("converts a recorded peak to kW and keeps each session's state-of-charge range", () => {
    const [point] = computePowerPoints([
      session({ id: "s", chargingType: "DC", peakPowerW: 62500, startSocPercent: 20, endSocPercent: 80 }),
    ]);
    expect(point).toMatchObject({ peakKw: 62.5, chargingType: "DC", startSocPercent: 20, endSocPercent: 80 });
  });

  it("orders sessions oldest first", () => {
    const points = computePowerPoints([
      session({ id: "later", startedAt: "2026-03-05T10:00:00.000Z" }),
      session({ id: "earlier", startedAt: "2026-03-01T10:00:00.000Z" }),
    ]);
    expect(points.map((p) => p.sessionId)).toEqual(["earlier", "later"]);
  });
});

describe("cell voltage spread (6.3a)", () => {
  function m(id: string, serviceRecordId: string | null, value: number, observedAt = "2026-03-12T12:00:00.000Z"): Measurement {
    return {
      id,
      vehicleId: "v",
      metricId: "metric",
      observedAt,
      value,
      unit: "V",
      valueText: null,
      odometer: null,
      serviceRecordId,
      keyValueId: null,
      source: null,
      method: null,
      phase: null,
      groupLabel: null,
      restState: null,
      socPercent: null,
      temperatureC: null,
      createdAt: STAMP,
      updatedAt: STAMP,
    };
  }
  const records = (entries: Array<[string, string, number, number | null]>) =>
    new Map(entries.map(([id, date, odometer, socPercent]) => [id, { date, odometer, socPercent }]));

  it("is 0.007 V at 80% for 3.912 V maximum and 3.905 V minimum", () => {
    const [point] = computeCellSpread({
      minMeasurements: [m("a", "r1", 3.905)],
      maxMeasurements: [m("b", "r1", 3.912)],
      records: records([["r1", "2026-03-12", 10000, 80]]),
      socTolerancePoints: 10,
    });
    expect(point?.spreadVolts).toBeCloseTo(0.007, 6);
    expect(point).toMatchObject({ socPercent: 80, odometer: 10000, observedAt: "2026-03-12T12:00:00.000Z", notComparableWithPrevious: false });
  });

  it("gives no spread when only the maximum or only the minimum was recorded", () => {
    const base = { records: records([["r1", "2026-03-12", 10000, 80]]), socTolerancePoints: 10 };
    expect(computeCellSpread({ ...base, minMeasurements: [], maxMeasurements: [m("b", "r1", 3.912)] })).toEqual([]);
    expect(computeCellSpread({ ...base, minMeasurements: [m("a", "r1", 3.905)], maxMeasurements: [] })).toEqual([]);
  });

  it("leaves out a spread below zero and a measurement not tied to a service", () => {
    const base = { records: records([["r1", "2026-03-12", 10000, 80]]), socTolerancePoints: 10 };
    expect(
      computeCellSpread({ ...base, minMeasurements: [m("a", "r1", 3.95)], maxMeasurements: [m("b", "r1", 3.9)] }),
    ).toEqual([]);
    expect(
      computeCellSpread({ ...base, minMeasurements: [m("a", null, 3.9)], maxMeasurements: [m("b", null, 3.95)] }),
    ).toEqual([]);
  });

  it("uses the latest reading when a visit has several", () => {
    const [point] = computeCellSpread({
      minMeasurements: [m("a1", "r1", 3.8, "2026-03-12T10:00:00.000Z"), m("a2", "r1", 3.9, "2026-03-12T12:00:00.000Z")],
      maxMeasurements: [m("b", "r1", 3.95)],
      records: records([["r1", "2026-03-12", 10000, 80]]),
      socTolerancePoints: 10,
    });
    expect(point?.spreadVolts).toBeCloseTo(0.05, 6);
  });

  it("marks a spread as not comparable when the states of charge differ by more than the tolerance", () => {
    const points = computeCellSpread({
      minMeasurements: [m("a1", "r1", 3.9), m("a2", "r2", 3.9), m("a3", "r3", 3.9), m("a4", "r4", 3.9)],
      maxMeasurements: [m("b1", "r1", 3.91), m("b2", "r2", 3.91), m("b3", "r3", 3.91), m("b4", "r4", 3.91)],
      records: records([
        ["r1", "2026-01-10", 5000, 80],
        ["r2", "2026-02-10", 7000, 85], // 5 points away: comparable
        ["r3", "2026-03-10", 9000, 60], // 25 points away: not comparable
        ["r4", "2026-04-10", 11000, null], // unknown: cannot be judged
      ]),
      socTolerancePoints: 10,
    });
    expect(points.map((p) => p.notComparableWithPrevious)).toEqual([false, false, true, true]);
  });

  it("allows exactly the tolerance", () => {
    const points = computeCellSpread({
      minMeasurements: [m("a1", "r1", 3.9), m("a2", "r2", 3.9)],
      maxMeasurements: [m("b1", "r1", 3.91), m("b2", "r2", 3.91)],
      records: records([
        ["r1", "2026-01-10", 5000, 80],
        ["r2", "2026-02-10", 7000, 70],
      ]),
      socTolerancePoints: 10,
    });
    expect(points[1]?.notComparableWithPrevious).toBe(false);
  });
});

describe("efficiency windows (6.1, 6.1a, 6.1b, 6.1c)", () => {
  it("works the spec's 400 km example: 80% to 70%, 50 kWh, 57 kWh in (60 kWh from the charger)", () => {
    const readings = [
      reading({ id: "A", recordedAt: "2026-03-01T08:00:00.000Z", value: 10000, socPercent: 80 }),
      reading({ id: "RS", recordedAt: "2026-03-03T18:00:00.000Z", value: 10200, origin: "charging_session", originId: "S" }),
      reading({ id: "B", recordedAt: "2026-03-05T08:00:00.000Z", value: 10400, socPercent: 70 }),
    ];
    const s = session({ id: "S", startedAt: "2026-03-03T18:00:00.000Z", batteryEnergyWh: 57000, chargerEnergyWh: 60000, odometer: 10200 });

    // A minimum of 400 merges the two 200 km windows into the one 400 km window, with the session inside it.
    const windows = computeEfficiencyWindows({
      readings,
      sessions: [s],
      vehicle: rated50,
      settings: { ...settings, efficiencyMinWindowDistance: 400 },
    });

    expect(windows).toHaveLength(1);
    const w = windows[0]!;
    expect(w).toMatchObject({
      startReadingId: "A",
      endReadingId: "B",
      distance: 400,
      sessionsWithin: 1,
      chargedBatteryWh: 57000,
      chargedChargerWh: 60000,
      startSocPercent: 80,
      endSocPercent: 70,
      capacityWh: 50000,
      capacitySource: "rated",
      correction: "corrected",
      uncorrectedReason: null,
      energyUsedWh: 62000,
      chargerBasis: "window_sessions",
    });
    expect(w.batteryPer100).toBeCloseTo(15.5, 6);
    expect(w.chargerPer100).toBeCloseTo(16.316, 2);
  });

  const twoSessions = () => {
    const s1 = session({ id: "S1", startedAt: "2026-03-01T18:00:00.000Z", odometer: 12000, startSocPercent: 25, endSocPercent: 95, batteryEnergyWh: 35000, chargerEnergyWh: 43750 });
    const s2 = session({ id: "S2", startedAt: "2026-03-04T18:00:00.000Z", odometer: 12250, startSocPercent: 25, endSocPercent: 85, batteryEnergyWh: 30000, chargerEnergyWh: 37500 });
    const r1 = reading({ id: "R1", recordedAt: s1.startedAt, value: 12000, origin: "charging_session", originId: "S1" });
    const r2 = reading({ id: "R2", recordedAt: s2.startedAt, value: 12250, origin: "charging_session", originId: "S2" });
    return { s1, s2, r1, r2 };
  };

  it("is 14 kWh/100 km between two sessions with nothing charged between them", () => {
    const { s1, s2, r1, r2 } = twoSessions();
    const [w] = computeEfficiencyWindows({ readings: [r1, r2], sessions: [s1, s2], vehicle: rated50, settings });

    expect(w).toMatchObject({ distance: 250, sessionsWithin: 0, startSocPercent: 95, endSocPercent: 25, energyUsedWh: 35000, correction: "corrected" });
    expect(w!.batteryPer100).toBeCloseTo(14, 6);
  });

  it("scales the charger-side figure by the vehicle's median charging efficiency when nothing was charged in the window", () => {
    const { s1, s2, r1, r2 } = twoSessions();
    const [w] = computeEfficiencyWindows({ readings: [r1, r2], sessions: [s1, s2], vehicle: rated50, settings });
    // Both sessions delivered 80% of the charger's energy to the battery, so 35 kWh used is 43.75 kWh from the charger.
    expect(w?.chargerBasis).toBe("vehicle_median");
    expect(w?.chargerPer100).toBeCloseTo(17.5, 6);
  });

  it("counts a boundary session toward the next window only, through its state of charge", () => {
    const { s1, s2, r1, r2 } = twoSessions();
    const s3 = session({ id: "S3", startedAt: "2026-03-07T18:00:00.000Z", odometer: 12500, startSocPercent: 30, endSocPercent: 80, batteryEnergyWh: 25000, chargerEnergyWh: 31250 });
    const r3 = reading({ id: "R3", recordedAt: s3.startedAt, value: 12500, origin: "charging_session", originId: "S3" });

    const windows = computeEfficiencyWindows({ readings: [r1, r2, r3], sessions: [s1, s2, s3], vehicle: rated50, settings });
    expect(windows.map((w) => [w.startReadingId, w.endReadingId, w.sessionsWithin, Math.round(w.energyUsedWh)])).toEqual([
      ["R1", "R2", 0, 35000],
      // S2's 30 kWh is not added here: it reaches this window as its 85% end state of charge.
      ["R2", "R3", 0, 27500],
    ]);
    expect(windows[1]!.batteryPer100).toBeCloseTo(11, 6);
  });

  it("falls back to charged energy alone, and says why, when a state of charge is missing", () => {
    const readings = [
      reading({ id: "A", recordedAt: "2026-03-01T08:00:00.000Z", value: 10000, socPercent: null }),
      reading({ id: "RS", recordedAt: "2026-03-03T18:00:00.000Z", value: 10200, origin: "charging_session", originId: "S" }),
      reading({ id: "B", recordedAt: "2026-03-05T08:00:00.000Z", value: 10400, socPercent: 70 }),
    ];
    const s = session({ id: "S", startedAt: "2026-03-03T18:00:00.000Z", batteryEnergyWh: 57000, chargerEnergyWh: 60000 });

    const [w] = computeEfficiencyWindows({ readings, sessions: [s], vehicle: rated50, settings: { ...settings, efficiencyMinWindowDistance: 400 } });
    expect(w).toMatchObject({ correction: "uncorrected", uncorrectedReason: "soc_missing", energyUsedWh: 57000, chargerBasis: "charged_energy" });
    expect(w!.batteryPer100).toBeCloseTo(14.25, 6);
    expect(w!.chargerPer100).toBeCloseTo(15, 6);
  });

  it("is uncorrected, for want of a capacity, when there is neither an estimate nor a rated capacity", () => {
    const readings = [
      reading({ id: "A", recordedAt: "2026-03-01T08:00:00.000Z", value: 10000, socPercent: 80 }),
      reading({ id: "RS", recordedAt: "2026-03-03T18:00:00.000Z", value: 10200, origin: "charging_session", originId: "S" }),
      reading({ id: "B", recordedAt: "2026-03-05T08:00:00.000Z", value: 10400, socPercent: 70 }),
    ];
    const s = session({ id: "S", startedAt: "2026-03-03T18:00:00.000Z", batteryEnergyWh: 57000, chargerEnergyWh: 60000 });

    const [w] = computeEfficiencyWindows({
      readings,
      sessions: [s],
      vehicle: { ratedCapacityWh: null },
      settings: { ...settings, efficiencyMinWindowDistance: 400 },
    });
    expect(w).toMatchObject({ correction: "uncorrected", uncorrectedReason: "no_capacity", capacityWh: null, energyUsedWh: 57000 });
  });

  it("prefers the median of estimates over the rated capacity", () => {
    const history = [49800, 50200, 50000, 49500, 50400].map((capacity, i) =>
      session({ id: `h${i}`, startedAt: `2026-02-0${i + 1}T10:00:00.000Z`, batteryEnergyWh: capacity * 0.6, startSocPercent: 20, endSocPercent: 80 }),
    );
    const readings = [
      reading({ id: "A", recordedAt: "2026-03-01T08:00:00.000Z", value: 10000, socPercent: 90 }),
      reading({ id: "B", recordedAt: "2026-03-02T08:00:00.000Z", value: 10100, socPercent: 60 }),
    ];
    const [w] = computeEfficiencyWindows({ readings, sessions: history, vehicle: { ratedCapacityWh: 60000 }, settings });
    expect(w).toMatchObject({ capacityWh: 50000, capacitySource: "estimates" });
    expect(w!.batteryPer100).toBeCloseTo(15, 6); // 30% of 50 kWh over 100 km, not 18 from the rated 60 kWh
  });

  it("produces no value for a window with no charging and no way to correct it", () => {
    const readings = [
      reading({ id: "A", recordedAt: "2026-03-01T08:00:00.000Z", value: 10000 }),
      reading({ id: "B", recordedAt: "2026-03-08T08:00:00.000Z", value: 10300 }),
    ];
    expect(computeEfficiencyWindows({ readings, sessions: [], vehicle: rated50, settings })).toEqual([]);
  });

  it("produces no window from a single reading", () => {
    const readings = [reading({ id: "A", recordedAt: "2026-03-01T08:00:00.000Z", value: 10000, socPercent: 80 })];
    expect(computeEfficiencyWindows({ readings, sessions: [], vehicle: rated50, settings })).toEqual([]);
  });

  describe("minimum window distance", () => {
    const manual = (id: string, day: number, value: number) =>
      reading({ id, recordedAt: `2026-03-${String(day).padStart(2, "0")}T08:00:00.000Z`, value, socPercent: 90 - value / 10 });

    it("merges a 20 km window with the following 60 km window into one 80 km window", () => {
      const windows = computeEfficiencyWindows({
        readings: [manual("A", 1, 0), manual("B", 2, 20), manual("C", 3, 80)],
        sessions: [],
        vehicle: rated50,
        settings,
      });
      expect(windows.map((w) => [w.startReadingId, w.endReadingId, w.distance])).toEqual([["A", "C", 80]]);
    });

    it("emits a window at exactly the minimum and merges one just below it", () => {
      const exact = computeEfficiencyWindows({ readings: [manual("A", 1, 0), manual("B", 2, 50)], sessions: [], vehicle: rated50, settings });
      expect(exact).toHaveLength(1);
      const below = computeEfficiencyWindows({ readings: [manual("A", 1, 0), manual("B", 2, 49)], sessions: [], vehicle: rated50, settings });
      expect(below).toEqual([]);
    });

    it("gives no value yet for a short remainder at the end", () => {
      const windows = computeEfficiencyWindows({
        readings: [manual("A", 1, 0), manual("B", 2, 100), manual("C", 3, 120)],
        sessions: [],
        vehicle: rated50,
        settings,
      });
      expect(windows.map((w) => [w.startReadingId, w.endReadingId])).toEqual([["A", "B"]]);
    });

    it("starts a fresh window after one that was long enough", () => {
      const windows = computeEfficiencyWindows({
        readings: [manual("A", 1, 0), manual("B", 2, 60), manual("C", 3, 80), manual("D", 4, 140)],
        sessions: [],
        vehicle: rated50,
        settings,
      });
      expect(windows.map((w) => [w.startReadingId, w.endReadingId, w.distance])).toEqual([
        ["A", "B", 60],
        ["B", "D", 80],
      ]);
    });

    it("never spans a reading that is lower than the one before it", () => {
      const readings = [
        reading({ id: "R0", recordedAt: "2026-03-01T08:00:00.000Z", value: 0, socPercent: 90 }),
        reading({ id: "R1", recordedAt: "2026-03-02T08:00:00.000Z", value: 100, socPercent: 80 }),
        reading({ id: "R2", recordedAt: "2026-03-03T08:00:00.000Z", value: 50, socPercent: 80 }),
        reading({ id: "R3", recordedAt: "2026-03-04T08:00:00.000Z", value: 200, socPercent: 60 }),
      ];
      const windows = computeEfficiencyWindows({ readings, sessions: [], vehicle: rated50, settings });
      expect(windows.map((w) => [w.startReadingId, w.endReadingId])).toEqual([
        ["R0", "R1"],
        ["R2", "R3"],
      ]);
      expect(windows[0]!.batteryPer100).toBeCloseTo(5, 6); // 10% of 50 kWh over 100
      expect(windows[1]!.batteryPer100).toBeCloseTo(6.667, 2); // 20% of 50 kWh over 150
    });

    it("does not make a window of readings at the same odometer value", () => {
      const readings = [
        reading({ id: "A", recordedAt: "2026-03-01T08:00:00.000Z", value: 100, socPercent: 80 }),
        reading({ id: "B", recordedAt: "2026-03-02T08:00:00.000Z", value: 100, socPercent: 80 }),
      ];
      expect(
        computeEfficiencyWindows({ readings, sessions: [], vehicle: rated50, settings: { ...settings, efficiencyMinWindowDistance: 0 } }),
      ).toEqual([]);
    });

    it("skips a window whose energy used comes out as zero or less", () => {
      const readings = [
        reading({ id: "A", recordedAt: "2026-03-01T08:00:00.000Z", value: 0, socPercent: 50 }),
        reading({ id: "B", recordedAt: "2026-03-02T08:00:00.000Z", value: 100, socPercent: 70 }),
      ];
      expect(computeEfficiencyWindows({ readings, sessions: [], vehicle: rated50, settings })).toEqual([]);
    });
  });
});

describe("cost reports (6.4, 6.4a, 6.4b)", () => {
  const range = { from: "2026-01-01", to: "2026-03-31" };
  const sessions = [
    session({ id: "jan", startedAt: "2026-01-15T10:00:00.000Z", chargerEnergyWh: 40000, costMinor: 400000, currency: "LKR" }),
    session({ id: "feb", startedAt: "2026-02-10T10:00:00.000Z", chargerEnergyWh: 35000 }),
    session({ id: "mar", startedAt: "2026-03-05T10:00:00.000Z", chargerEnergyWh: 30000, costMinor: 300000, currency: "LKR" }),
    session({ id: "outside", startedAt: "2025-12-31T10:00:00.000Z", chargerEnergyWh: 99000, costMinor: 999999, currency: "LKR" }),
  ];
  const readings = [
    reading({ id: "r1", recordedAt: "2026-01-15T10:00:00.000Z", value: 10000 }),
    reading({ id: "r2", recordedAt: "2026-03-10T10:00:00.000Z", value: 10550 }),
    reading({ id: "r0", recordedAt: "2025-12-31T10:00:00.000Z", value: 9000 }),
  ];

  it("totals charging cost for sessions that have one and says how many lacked it", () => {
    const report = chargingCostReport({ sessions, readings, range, distanceUnit: "km" });
    expect(report).toMatchObject({ sessions: 3, sessionsWithCost: 2, sessionsWithoutCost: 1, distance: 550, distanceUnit: "km" });
    expect(report.byCurrency).toEqual([
      {
        currency: "LKR",
        totalMinor: 700000,
        sessionsWithCost: 2,
        chargerEnergyWh: 70000,
        costPerKwhMinor: 10000,
        costPerDistanceMinor: 700000 / 550,
      },
    ]);
  });

  it("bases cost per energy on charger-side energy of the sessions that have a cost", () => {
    const report = chargingCostReport({ sessions, readings, range, distanceUnit: "km" });
    // 700,000 minor over 70 kWh of charger-side energy; the 35 kWh session with no cost is not in the divisor.
    expect(report.byCurrency[0]?.costPerKwhMinor).toBe(10000);
  });

  it("counts a cost of zero as a cost, not as a missing one", () => {
    const report = chargingCostReport({
      sessions: [session({ id: "free", startedAt: "2026-02-01T10:00:00.000Z", costMinor: 0, currency: "LKR" })],
      readings,
      range,
      distanceUnit: "km",
    });
    expect(report).toMatchObject({ sessionsWithCost: 1, sessionsWithoutCost: 0 });
    expect(report.byCurrency[0]?.totalMinor).toBe(0);
  });

  it("keeps currencies apart and gives no distance-based figure without two readings", () => {
    const report = chargingCostReport({
      sessions: [
        session({ id: "a", startedAt: "2026-02-01T10:00:00.000Z", costMinor: 1000, currency: "LKR" }),
        session({ id: "b", startedAt: "2026-02-02T10:00:00.000Z", costMinor: 500, currency: "USD" }),
      ],
      readings: [],
      range,
      distanceUnit: "mi",
    });
    expect(report.byCurrency.map((c) => [c.currency, c.totalMinor, c.costPerDistanceMinor])).toEqual([
      ["LKR", 1000, null],
      ["USD", 500, null],
    ]);
    expect(report).toMatchObject({ distance: null, distanceUnit: "mi" });
  });

  it("includes sessions on the first and last day of the range", () => {
    const report = chargingCostReport({
      sessions: [
        session({ id: "first", startedAt: "2026-01-01T00:00:00.000Z", costMinor: 1, currency: "LKR" }),
        session({ id: "last", startedAt: "2026-03-31T23:59:59.000Z", costMinor: 1, currency: "LKR" }),
        session({ id: "after", startedAt: "2026-04-01T00:00:00.000Z", costMinor: 1, currency: "LKR" }),
      ],
      readings: [],
      range,
      distanceUnit: "km",
    });
    expect(report.sessions).toBe(2);
  });

  it("measures distance between the first and last reading in the range", () => {
    expect(distanceInRange(readings, range)).toBe(550);
    expect(distanceInRange(readings.slice(0, 1), range)).toBeNull();
    expect(distanceInRange([], range)).toBeNull();
    const backwards = [
      reading({ id: "a", recordedAt: "2026-02-01T10:00:00.000Z", value: 500 }),
      reading({ id: "b", recordedAt: "2026-02-10T10:00:00.000Z", value: 400 }),
    ];
    expect(distanceInRange(backwards, range)).toBeNull();
  });

  const records = [
    head({ id: "a", date: "2026-01-20", costMinor: 1850000, currency: "LKR" }),
    head({ id: "b", date: "2026-02-20", costMinor: 400000, currency: "LKR" }),
    head({ id: "free", date: "2026-02-25", costMinor: 0, currency: "LKR" }),
    head({ id: "unknown", date: "2026-03-10" }),
    head({ id: "old", date: "2025-06-01", costMinor: 777, currency: "LKR" }),
  ];

  it("totals the paid services, counts the free one and says one has no cost recorded", () => {
    const report = maintenanceCostReport({ records, range });
    expect(report).toMatchObject({ services: 4, paid: 2, free: 1, notRecorded: 1 });
    expect(report.byCurrency).toEqual([{ currency: "LKR", totalMinor: 2250000 }]);
  });

  it("reports the spec's example: two paid, one free, one with no cost", () => {
    const report = maintenanceCostReport({
      records: [
        head({ id: "1", date: "2026-01-01", costMinor: 100, currency: "LKR" }),
        head({ id: "2", date: "2026-02-01", costMinor: 200, currency: "LKR" }),
        head({ id: "3", date: "2026-03-01", costMinor: 0, currency: "LKR" }),
        head({ id: "4", date: "2026-03-02" }),
      ],
      range,
    });
    expect([report.paid, report.free, report.notRecorded, report.byCurrency[0]?.totalMinor]).toEqual([2, 1, 1, 300]);
  });

  it("combines charging and maintenance per distance unit and says what it leaves out", () => {
    const charging = chargingCostReport({ sessions, readings, range, distanceUnit: "km" });
    const maintenance = maintenanceCostReport({ records, range });
    const running = runningCostReport(charging, maintenance);

    expect(running.includes).toEqual(["charging", "maintenance"]);
    expect(running.statement).toMatch(/charging and maintenance costs only/);
    expect(running.statement).toMatch(/Insurance/);
    expect(running).toMatchObject({ sessionsWithoutCost: 1, servicesWithoutCost: 1, distance: 550 });
    expect(running.byCurrency).toEqual([
      {
        currency: "LKR",
        totalMinor: 700000 + 2250000,
        chargingMinor: 700000,
        maintenanceMinor: 2250000,
        costPerDistanceMinor: (700000 + 2250000) / 550,
      },
    ]);
  });
});

describe("monthly breakdown (6.4c)", () => {
  it("lists the months in a range, inclusive, across a year end", () => {
    expect(monthsBetween({ from: "2025-11-15", to: "2026-02-03" })).toEqual(["2025-11", "2025-12", "2026-01", "2026-02"]);
    expect(monthsBetween({ from: "2026-03-01", to: "2026-03-31" })).toEqual(["2026-03"]);
  });

  it("makes the last six months six rows ending with the current month", () => {
    const range = lastMonths(6, "2026-03-20");
    expect(range).toEqual({ from: "2025-10-01", to: "2026-03-20" });
    expect(monthsBetween(range)).toHaveLength(6);
    expect(lastMonths(1, "2026-03-20").from).toBe("2026-03-01");
    expect(lastMonths(3, "2026-01-05").from).toBe("2025-11-01");
  });

  it("shows six rows, with a month that has nothing in it showing absent values, not zero", () => {
    const rows = monthlyBreakdown({
      range: lastMonths(6, "2026-03-20"),
      sessions: [
        session({ id: "a", startedAt: "2025-11-10T10:00:00.000Z", chargerEnergyWh: 40000, batteryEnergyWh: 38000, costMinor: 400000, currency: "LKR" }),
        session({ id: "b", startedAt: "2026-01-10T10:00:00.000Z", chargerEnergyWh: 30000, batteryEnergyWh: 28000 }),
      ],
      readings: [
        reading({ id: "r1", recordedAt: "2025-11-01T10:00:00.000Z", value: 1000 }),
        reading({ id: "r2", recordedAt: "2025-11-20T10:00:00.000Z", value: 1300 }),
        reading({ id: "r3", recordedAt: "2026-01-12T10:00:00.000Z", value: 1500 }),
      ],
      records: [head({ id: "s", date: "2025-11-25", costMinor: 1850000, currency: "LKR" })],
      windows: [],
    });

    expect(rows.map((r) => r.month)).toEqual(["2025-10", "2025-11", "2025-12", "2026-01", "2026-02", "2026-03"]);
    // October, December, February and March have no data at all: every value is absent.
    for (const month of ["2025-10", "2025-12", "2026-02", "2026-03"]) {
      expect(rows.find((r) => r.month === month)).toEqual({
        month,
        distance: null,
        chargedBatteryWh: null,
        chargedChargerWh: null,
        chargingCost: null,
        maintenanceCost: null,
        efficiency: null,
      });
    }
    expect(rows[1]).toMatchObject({
      distance: 300,
      chargedBatteryWh: 38000,
      chargedChargerWh: 40000,
      chargingCost: [{ currency: "LKR", totalMinor: 400000 }],
      maintenanceCost: [{ currency: "LKR", totalMinor: 1850000 }],
    });
    // January had a session but none with a cost, and a reading gap spanning December.
    expect(rows[3]).toMatchObject({ distance: 200, chargedChargerWh: 30000, chargingCost: null, maintenanceCost: null });
  });

  it("attributes each efficiency window to the month it ends in, weighted by distance", () => {
    const window = (o: Partial<EfficiencyWindow>): EfficiencyWindow => ({
      startReadingId: "a",
      endReadingId: "b",
      startAt: "2026-02-20T10:00:00.000Z",
      endAt: "2026-03-05T10:00:00.000Z",
      startOdometer: 0,
      endOdometer: 100,
      distance: 100,
      sessionsWithin: 0,
      chargedBatteryWh: 0,
      chargedChargerWh: 0,
      startSocPercent: 80,
      endSocPercent: 65,
      capacityWh: 50000,
      capacitySource: "rated",
      correction: "corrected",
      uncorrectedReason: null,
      energyUsedWh: 15000,
      batteryPer100: 15,
      chargerPer100: 17,
      chargerBasis: "vehicle_median",
      ...o,
    });

    const rows = monthlyBreakdown({
      range: { from: "2026-02-01", to: "2026-03-31" },
      sessions: [],
      readings: [],
      records: [],
      windows: [
        window({}),
        window({ endAt: "2026-03-20T10:00:00.000Z", distance: 300, energyUsedWh: 42000, batteryPer100: 14, chargerPer100: 18, correction: "uncorrected" }),
      ],
    });

    expect(rows[0]!.efficiency).toBeNull(); // the first window started in February but ends in March
    expect(rows[1]!.efficiency).toMatchObject({ windows: 2, uncorrectedWindows: 1 });
    expect(rows[1]!.efficiency!.batteryPer100).toBeCloseTo(14.25, 6); // (15 + 42) kWh over 400 km
    expect(rows[1]!.efficiency!.chargerPer100).toBeCloseTo(17.75, 6); // (17 + 54) kWh over 400 km
  });

  it("gives no charger-side efficiency for a month when one of its windows has none", () => {
    const rows = monthlyBreakdown({
      range: { from: "2026-03-01", to: "2026-03-31" },
      sessions: [],
      readings: [],
      records: [],
      windows: [
        {
          startReadingId: "a",
          endReadingId: "b",
          startAt: "2026-03-01T10:00:00.000Z",
          endAt: "2026-03-05T10:00:00.000Z",
          startOdometer: 0,
          endOdometer: 100,
          distance: 100,
          sessionsWithin: 0,
          chargedBatteryWh: 0,
          chargedChargerWh: 0,
          startSocPercent: 80,
          endSocPercent: 65,
          capacityWh: 50000,
          capacitySource: "rated",
          correction: "corrected",
          uncorrectedReason: null,
          energyUsedWh: 15000,
          batteryPer100: 15,
          chargerPer100: null,
          chargerBasis: null,
        },
      ],
    });
    expect(rows[0]!.efficiency).toMatchObject({ chargerPer100: null });
    expect(rows[0]!.efficiency!.batteryPer100).toBeCloseTo(15, 6);
  });
});
