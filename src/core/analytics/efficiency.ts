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

import type { ChargingSession, ChargingType, OdometerReading, Vehicle } from "../ports.js";
import type { Settings } from "../settings.js";
import { median } from "./stats.js";

// ---- battery capacity estimate -------------------------------------------------------------

/**
 * Apparent battery capacity worked out from one charge. It rests on the vehicle's displayed state
 * of charge, so it is an estimate and never a state-of-health figure.
 */
export interface CapacityEstimate {
  sessionId: string;
  /** The session's start time. */
  observedAt: string;
  odometer: number;
  /** Battery-side energy divided by the change in state of charge, in watt-hours. */
  capacityWh: number;
  startSocPercent: number;
  endSocPercent: number;
  chargingType: ChargingType;
  /** The estimate as a share of the rated capacity; null when the vehicle has none. */
  shareOfRatedPercent: number | null;
}

/**
 * One estimate per qualifying session: both states of charge recorded and a change of at least
 * the minimum. Battery-side energy is used, so AC and DC sessions share one series. A small
 * top-up is left out here but still counts for cost and efficiency elsewhere.
 */
export function computeCapacityEstimates(
  sessions: ChargingSession[],
  vehicle: Pick<Vehicle, "ratedCapacityWh">,
  minSocChangePoints: number,
): CapacityEstimate[] {
  const estimates: CapacityEstimate[] = [];
  for (const s of [...sessions].sort((a, b) => a.startedAt.localeCompare(b.startedAt))) {
    // Energy worked out from the battery levels cannot be used to estimate the capacity: that would be circular.
    if (s.batteryEnergyBasis !== "measured") continue;
    if (s.startSocPercent === null || s.endSocPercent === null) continue;
    const change = s.endSocPercent - s.startSocPercent;
    if (change <= 0 || change < minSocChangePoints || s.batteryEnergyWh <= 0) continue;

    const capacityWh = s.batteryEnergyWh / (change / 100);
    estimates.push({
      sessionId: s.id,
      observedAt: s.startedAt,
      odometer: s.odometer,
      capacityWh,
      startSocPercent: s.startSocPercent,
      endSocPercent: s.endSocPercent,
      chargingType: s.chargingType,
      shareOfRatedPercent: vehicle.ratedCapacityWh ? (capacityWh / vehicle.ratedCapacityWh) * 100 : null,
    });
  }
  return estimates;
}

export interface CapacityForCorrection {
  capacityWh: number;
  source: "estimates" | "rated";
}

/**
 * The capacity the efficiency correction uses: the median of the latest qualifying estimates
 * (a single noisy charge cannot skew it), else the rated capacity, else none.
 */
export function capacityForCorrection(
  estimates: CapacityEstimate[],
  vehicle: Pick<Vehicle, "ratedCapacityWh">,
  latestCount: number,
): CapacityForCorrection | null {
  const latest = [...estimates].sort((a, b) => a.observedAt.localeCompare(b.observedAt)).slice(-latestCount);
  const middle = median(latest.map((e) => e.capacityWh));
  if (middle !== null) return { capacityWh: middle, source: "estimates" };
  if (vehicle.ratedCapacityWh) return { capacityWh: vehicle.ratedCapacityWh, source: "rated" };
  return null;
}

// ---- charging efficiency -------------------------------------------------------------------

export interface ChargingEfficiencyPoint {
  sessionId: string;
  observedAt: string;
  odometer: number;
  chargingType: ChargingType;
  /** Battery-side energy as a percentage of charger-side energy. */
  efficiencyPercent: number;
}

/** Per-session charging efficiency. A session with no charger-side energy has none. */
export function computeChargingEfficiency(sessions: ChargingSession[]): ChargingEfficiencyPoint[] {
  return [...sessions]
    .sort((a, b) => a.startedAt.localeCompare(b.startedAt))
    .filter((s) => s.chargerEnergyWh > 0 && s.batteryEnergyBasis === "measured")
    .map((s) => ({
      sessionId: s.id,
      observedAt: s.startedAt,
      odometer: s.odometer,
      chargingType: s.chargingType,
      efficiencyPercent: (s.batteryEnergyWh / s.chargerEnergyWh) * 100,
    }));
}

/** The vehicle's typical battery-over-charger ratio (a fraction), or null with no usable session. */
export function medianChargingEfficiency(sessions: ChargingSession[], options: { measuredOnly?: boolean } = {}): number | null {
  return median(
    sessions
      .filter((s) => s.chargerEnergyWh > 0 && (!options.measuredOnly || s.batteryEnergyBasis === "measured"))
      .map((s) => s.batteryEnergyWh / s.chargerEnergyWh),
  );
}

export interface ChargerEnergyPerPointPoint {
  sessionId: string;
  observedAt: string;
  odometer: number;
  chargingType: ChargingType;
  /** Energy drawn from the charger for each percentage point the battery level rose, in kWh. */
  kwhPerPoint: number;
  startSocPercent: number;
  endSocPercent: number;
}

/**
 * Charger energy needed per 1% of battery, for sessions whose battery level rose by at least the minimum. It needs only
 * the charger's figure and the two percentages, so it works for cars that show no energy. A rising trend means the battery
 * holds less (or charging has become less efficient). It combines both, and does not separate them.
 */
export function computeChargerEnergyPerPoint(sessions: ChargingSession[], minSocChangePoints: number): ChargerEnergyPerPointPoint[] {
  return [...sessions]
    .sort((a, b) => a.startedAt.localeCompare(b.startedAt))
    .flatMap((s) => {
      if (s.startSocPercent === null || s.endSocPercent === null || s.chargerEnergyWh <= 0) return [];
      const change = s.endSocPercent - s.startSocPercent;
      if (change <= 0 || change < minSocChangePoints) return [];
      return [
        {
          sessionId: s.id,
          observedAt: s.startedAt,
          odometer: s.odometer,
          chargingType: s.chargingType,
          kwhPerPoint: s.chargerEnergyWh / 1000 / change,
          startSocPercent: s.startSocPercent,
          endSocPercent: s.endSocPercent,
        },
      ];
    });
}

// ---- energy efficiency windows -------------------------------------------------------------

export interface EfficiencyWindow {
  startReadingId: string;
  endReadingId: string;
  startAt: string;
  endAt: string;
  startOdometer: number;
  endOdometer: number;
  distance: number;
  /** Sessions that started strictly between the window's two readings. */
  sessionsWithin: number;
  chargedBatteryWh: number;
  chargedChargerWh: number;
  startSocPercent: number | null;
  endSocPercent: number | null;
  capacityWh: number | null;
  capacitySource: "estimates" | "rated" | null;
  /** "uncorrected" means the change in stored energy could not be accounted for. */
  correction: "corrected" | "uncorrected";
  uncorrectedReason: "soc_missing" | "no_capacity" | null;
  energyUsedWh: number;
  /** Driving efficiency, kWh per 100 distance units. */
  batteryPer100: number;
  /** Energy cost of driving including charging loss; null when it cannot be worked out. */
  chargerPer100: number | null;
  chargerBasis: "window_sessions" | "vehicle_median" | "charged_energy" | null;
}

export interface EfficiencyInput {
  readings: OdometerReading[];
  sessions: ChargingSession[];
  vehicle: Pick<Vehicle, "ratedCapacityWh">;
  settings: Pick<
    Settings,
    "efficiencyMinWindowDistance" | "capacityMinSocChangePoints" | "capacityEstimatesForCorrection"
  >;
}

function byTime(a: OdometerReading, b: OdometerReading): number {
  return a.recordedAt.localeCompare(b.recordedAt) || a.createdAt.localeCompare(b.createdAt);
}

/**
 * Energy efficiency over windows between odometer readings (spec: ev-analytics).
 *
 * - Windows run between consecutive readings. One shorter than the minimum distance is merged
 *   with the next; a short remainder at the end gives no value yet.
 * - Only sessions that start strictly between a window's readings count as charged within it.
 *   A session at a boundary counts through its state of charge: its end state of charge opens
 *   the window after it and its start state of charge closes the window before it.
 * - Energy used is battery-side energy charged within the window plus stored energy at its
 *   start minus stored energy at its end (state of charge times capacity). Where either state
 *   of charge or the capacity is missing, it falls back to charged energy alone and says so.
 * - A reading lower than the one before it breaks the chain: no window spans it.
 */
export function computeEfficiencyWindows(input: EfficiencyInput): EfficiencyWindow[] {
  const readings = [...input.readings].sort(byTime);
  const sessions = [...input.sessions].sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  const sessionsById = new Map(sessions.map((s) => [s.id, s]));

  const estimates = computeCapacityEstimates(sessions, input.vehicle, input.settings.capacityMinSocChangePoints);
  const capacity = capacityForCorrection(estimates, input.vehicle, input.settings.capacityEstimatesForCorrection);
  const medianEfficiency = medianChargingEfficiency(sessions);

  const socAtStart = (reading: OdometerReading): number | null => {
    if (reading.origin === "charging_session") {
      return (reading.originId ? sessionsById.get(reading.originId)?.endSocPercent : null) ?? null;
    }
    return reading.socPercent;
  };
  const socAtEnd = (reading: OdometerReading): number | null => {
    if (reading.origin === "charging_session") {
      return (reading.originId ? sessionsById.get(reading.originId)?.startSocPercent : null) ?? null;
    }
    return reading.socPercent;
  };

  const windows: EfficiencyWindow[] = [];
  let startIndex = 0;
  for (let i = 1; i < readings.length; i++) {
    const previous = readings[i - 1]!;
    const current = readings[i]!;
    if (current.value < previous.value) {
      startIndex = i;
      continue;
    }

    const first = readings[startIndex]!;
    const distance = current.value - first.value;
    if (distance <= 0 || distance < input.settings.efficiencyMinWindowDistance) continue;

    const within = sessions.filter((s) => s.startedAt > first.recordedAt && s.startedAt < current.recordedAt);
    const chargedBatteryWh = within.reduce((sum, s) => sum + s.batteryEnergyWh, 0);
    const chargedChargerWh = within.reduce((sum, s) => sum + s.chargerEnergyWh, 0);

    const startSoc = socAtStart(first);
    const endSoc = socAtEnd(current);
    const corrected = startSoc !== null && endSoc !== null && capacity !== null;

    const energyUsedWh = corrected
      ? chargedBatteryWh + ((startSoc - endSoc) / 100) * capacity.capacityWh
      : chargedBatteryWh;

    // The window has been consumed whether or not it yields a value.
    startIndex = i;
    if (energyUsedWh <= 0) continue;

    let chargerPer100: number | null = null;
    let chargerBasis: EfficiencyWindow["chargerBasis"] = null;
    if (corrected) {
      let loss: number | null = null; // charger-side energy per unit of battery-side energy
      if (chargedBatteryWh > 0 && chargedChargerWh > 0) {
        loss = chargedChargerWh / chargedBatteryWh;
        chargerBasis = "window_sessions";
      } else if (medianEfficiency !== null && medianEfficiency > 0) {
        loss = 1 / medianEfficiency;
        chargerBasis = "vehicle_median";
      }
      if (loss !== null) chargerPer100 = ((energyUsedWh * loss) / 1000 / distance) * 100;
    } else if (chargedChargerWh > 0) {
      chargerPer100 = (chargedChargerWh / 1000 / distance) * 100;
      chargerBasis = "charged_energy";
    }

    windows.push({
      startReadingId: first.id,
      endReadingId: current.id,
      startAt: first.recordedAt,
      endAt: current.recordedAt,
      startOdometer: first.value,
      endOdometer: current.value,
      distance,
      sessionsWithin: within.length,
      chargedBatteryWh,
      chargedChargerWh,
      startSocPercent: startSoc,
      endSocPercent: endSoc,
      capacityWh: capacity?.capacityWh ?? null,
      capacitySource: capacity?.source ?? null,
      correction: corrected ? "corrected" : "uncorrected",
      uncorrectedReason: corrected ? null : startSoc === null || endSoc === null ? "soc_missing" : "no_capacity",
      energyUsedWh,
      batteryPer100: (energyUsedWh / 1000 / distance) * 100,
      chargerPer100,
      chargerBasis,
    });
  }
  return windows;
}
