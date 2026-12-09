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

import type { ChargingSession, OdometerReading, ServiceRecordHead } from "../ports.js";
import type { DistanceUnit } from "../units.js";
import type { EfficiencyWindow } from "./efficiency.js";

/** An inclusive range of dates (YYYY-MM-DD). */
export interface DateRange {
  from: string;
  to: string;
}

const rangeStart = (range: DateRange) => `${range.from}T00:00:00.000Z`;
const rangeEnd = (range: DateRange) => `${range.to}T23:59:59.999Z`;

/** A cost in one currency, in minor units. Currencies are never added together. */
export interface CurrencyAmount {
  currency: string;
  totalMinor: number;
}

function addTo(totals: Map<string, number>, currency: string, minor: number): void {
  totals.set(currency, (totals.get(currency) ?? 0) + minor);
}

function toAmounts(totals: Map<string, number>): CurrencyAmount[] {
  return [...totals.entries()].map(([currency, totalMinor]) => ({ currency, totalMinor })).sort((a, b) => a.currency.localeCompare(b.currency));
}

/**
 * Distance driven in a range: from the first to the last odometer reading inside it. It needs two
 * readings, and a range that appears to go backwards has no distance.
 */
export function distanceInRange(readings: OdometerReading[], range: DateRange): number | null {
  const inside = readings
    .filter((r) => r.recordedAt >= rangeStart(range) && r.recordedAt <= rangeEnd(range))
    .sort((a, b) => a.recordedAt.localeCompare(b.recordedAt) || a.createdAt.localeCompare(b.createdAt));
  if (inside.length < 2) return null;
  const distance = inside[inside.length - 1]!.value - inside[0]!.value;
  return distance >= 0 ? distance : null;
}

// ---- charging cost -------------------------------------------------------------------------

export interface ChargingCostByCurrency extends CurrencyAmount {
  sessionsWithCost: number;
  /** Charger-side energy of the sessions that have a cost, in watt-hours. */
  chargerEnergyWh: number;
  /** Minor units per kWh of charger-side energy; null when there is no energy to divide by. */
  costPerKwhMinor: number | null;
  /** Minor units per distance unit; null without a distance for the range. */
  costPerDistanceMinor: number | null;
}

export interface ChargingCostReport {
  range: DateRange;
  distanceUnit: DistanceUnit;
  sessions: number;
  /** Sessions with a cost recorded. */
  sessionsWithCost: number;
  /** Sessions with no cost recorded. They are left out of the totals, never counted as zero. */
  sessionsWithoutCost: number;
  distance: number | null;
  byCurrency: ChargingCostByCurrency[];
}

export function chargingCostReport(input: {
  sessions: ChargingSession[];
  readings: OdometerReading[];
  range: DateRange;
  distanceUnit: DistanceUnit;
}): ChargingCostReport {
  const inRange = input.sessions.filter((s) => s.startedAt >= rangeStart(input.range) && s.startedAt <= rangeEnd(input.range));
  const distance = distanceInRange(input.readings, input.range);

  const totals = new Map<string, number>();
  const energy = new Map<string, number>();
  const counts = new Map<string, number>();
  let withCost = 0;
  for (const s of inRange) {
    if (s.costMinor === null || s.currency === null) continue;
    withCost += 1;
    addTo(totals, s.currency, s.costMinor);
    addTo(energy, s.currency, s.chargerEnergyWh);
    addTo(counts, s.currency, 1);
  }

  return {
    range: input.range,
    distanceUnit: input.distanceUnit,
    sessions: inRange.length,
    sessionsWithCost: withCost,
    sessionsWithoutCost: inRange.length - withCost,
    distance,
    byCurrency: toAmounts(totals).map((amount) => {
      const chargerEnergyWh = energy.get(amount.currency) ?? 0;
      return {
        ...amount,
        sessionsWithCost: counts.get(amount.currency) ?? 0,
        chargerEnergyWh,
        costPerKwhMinor: chargerEnergyWh > 0 ? amount.totalMinor / (chargerEnergyWh / 1000) : null,
        costPerDistanceMinor: distance !== null && distance > 0 ? amount.totalMinor / distance : null,
      };
    }),
  };
}

// ---- maintenance cost ----------------------------------------------------------------------

export interface MaintenanceCostReport {
  range: DateRange;
  services: number;
  /** Services with a cost above zero. */
  paid: number;
  /** Services recorded as free (cost zero). They count in the totals as zero. */
  free: number;
  /** Services with no cost recorded. Left out, never counted as zero. */
  notRecorded: number;
  byCurrency: CurrencyAmount[];
}

export function maintenanceCostReport(input: { records: ServiceRecordHead[]; range: DateRange }): MaintenanceCostReport {
  const inRange = input.records.filter((r) => r.date >= input.range.from && r.date <= input.range.to);
  const totals = new Map<string, number>();
  let paid = 0;
  let free = 0;
  let notRecorded = 0;
  for (const r of inRange) {
    if (r.costMinor === null || r.currency === null) {
      notRecorded += 1;
      continue;
    }
    if (r.costMinor === 0) free += 1;
    else paid += 1;
    addTo(totals, r.currency, r.costMinor);
  }
  return { range: input.range, services: inRange.length, paid, free, notRecorded, byCurrency: toAmounts(totals) };
}

// ---- running cost --------------------------------------------------------------------------

export interface RunningCostReport {
  range: DateRange;
  distanceUnit: DistanceUnit;
  distance: number | null;
  /** Always charging and maintenance only. */
  includes: readonly ["charging", "maintenance"];
  /** What the figure leaves out, stated so it is not mistaken for the whole cost of owning the car. */
  statement: string;
  sessionsWithoutCost: number;
  servicesWithoutCost: number;
  byCurrency: Array<CurrencyAmount & { chargingMinor: number; maintenanceMinor: number; costPerDistanceMinor: number | null }>;
}

export function runningCostReport(charging: ChargingCostReport, maintenance: MaintenanceCostReport): RunningCostReport {
  const currencies = new Set([...charging.byCurrency.map((c) => c.currency), ...maintenance.byCurrency.map((c) => c.currency)]);
  const byCurrency = [...currencies].sort().map((currency) => {
    const chargingMinor = charging.byCurrency.find((c) => c.currency === currency)?.totalMinor ?? 0;
    const maintenanceMinor = maintenance.byCurrency.find((c) => c.currency === currency)?.totalMinor ?? 0;
    const totalMinor = chargingMinor + maintenanceMinor;
    return {
      currency,
      totalMinor,
      chargingMinor,
      maintenanceMinor,
      costPerDistanceMinor: charging.distance !== null && charging.distance > 0 ? totalMinor / charging.distance : null,
    };
  });
  return {
    range: charging.range,
    distanceUnit: charging.distanceUnit,
    distance: charging.distance,
    includes: ["charging", "maintenance"],
    statement:
      "Covers charging and maintenance costs only. Insurance, registration, purchase price and any other cost are not recorded here.",
    sessionsWithoutCost: charging.sessionsWithoutCost,
    servicesWithoutCost: maintenance.notRecorded,
    byCurrency,
  };
}

// ---- monthly breakdown ---------------------------------------------------------------------

export interface MonthlyRow {
  /** YYYY-MM. */
  month: string;
  /** Distance between readings that fall in the month; null when no reading falls in it. */
  distance: number | null;
  /** Energy charged in the month; null when nothing was charged. */
  chargedBatteryWh: number | null;
  chargedChargerWh: number | null;
  /** Charging cost by currency; null when no session in the month has a cost. */
  chargingCost: CurrencyAmount[] | null;
  /** Maintenance cost by currency; null when no service in the month has a cost. */
  maintenanceCost: CurrencyAmount[] | null;
  /** Efficiency of the windows that end in the month, weighted by distance; null when none end in it. */
  efficiency: {
    batteryPer100: number;
    chargerPer100: number | null;
    windows: number;
    uncorrectedWindows: number;
  } | null;
}

export function monthOf(isoOrDate: string): string {
  return isoOrDate.slice(0, 7);
}

/** Every month from the one containing `from` through the one containing `to`, inclusive. */
export function monthsBetween(range: DateRange): string[] {
  const months: string[] = [];
  let [year, month] = [Number(range.from.slice(0, 4)), Number(range.from.slice(5, 7))];
  const last = monthOf(range.to);
  for (;;) {
    const key = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}`;
    if (key > last) break;
    months.push(key);
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }
  return months;
}

/**
 * The range covering the current month and the `count - 1` months before it, ending today.
 * "The last six months" is six monthly rows.
 */
export function lastMonths(count: number, today: string): DateRange {
  let year = Number(today.slice(0, 4));
  let month = Number(today.slice(5, 7)) - (count - 1);
  while (month < 1) {
    month += 12;
    year -= 1;
  }
  return { from: `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-01`, to: today };
}

export function monthlyBreakdown(input: {
  range: DateRange;
  sessions: ChargingSession[];
  readings: OdometerReading[];
  records: ServiceRecordHead[];
  windows: EfficiencyWindow[];
}): MonthlyRow[] {
  const readings = [...input.readings].sort(
    (a, b) => a.recordedAt.localeCompare(b.recordedAt) || a.createdAt.localeCompare(b.createdAt),
  );

  return monthsBetween(input.range).map((month): MonthlyRow => {
    // Distance between consecutive readings is attributed to the month of the later reading.
    let distance: number | null = null;
    for (let i = 1; i < readings.length; i++) {
      if (monthOf(readings[i]!.recordedAt) !== month) continue;
      const step = readings[i]!.value - readings[i - 1]!.value;
      if (step >= 0) distance = (distance ?? 0) + step;
    }

    const sessions = input.sessions.filter((s) => monthOf(s.startedAt) === month);
    const chargingTotals = new Map<string, number>();
    for (const s of sessions) if (s.costMinor !== null && s.currency !== null) addTo(chargingTotals, s.currency, s.costMinor);

    const records = input.records.filter((r) => monthOf(r.date) === month);
    const maintenanceTotals = new Map<string, number>();
    for (const r of records) if (r.costMinor !== null && r.currency !== null) addTo(maintenanceTotals, r.currency, r.costMinor);

    const ending = input.windows.filter((w) => monthOf(w.endAt) === month);
    let efficiency: MonthlyRow["efficiency"] = null;
    if (ending.length > 0) {
      const used = ending.reduce((sum, w) => sum + w.energyUsedWh, 0);
      const covered = ending.reduce((sum, w) => sum + w.distance, 0);
      // The charger-side figure is only given when every window in the month has one.
      const chargerEnergy = ending.every((w) => w.chargerPer100 !== null)
        ? ending.reduce((sum, w) => sum + (w.chargerPer100! * w.distance) / 100, 0)
        : null;
      efficiency = {
        batteryPer100: (used / 1000 / covered) * 100,
        chargerPer100: chargerEnergy === null ? null : (chargerEnergy / covered) * 100,
        windows: ending.length,
        uncorrectedWindows: ending.filter((w) => w.correction === "uncorrected").length,
      };
    }

    return {
      month,
      distance,
      chargedBatteryWh: sessions.length > 0 ? sessions.reduce((sum, s) => sum + s.batteryEnergyWh, 0) : null,
      chargedChargerWh: sessions.length > 0 ? sessions.reduce((sum, s) => sum + s.chargerEnergyWh, 0) : null,
      chargingCost: chargingTotals.size > 0 ? toAmounts(chargingTotals) : null,
      maintenanceCost: maintenanceTotals.size > 0 ? toAmounts(maintenanceTotals) : null,
      efficiency,
    };
  });
}
