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

import { NotFoundError } from "../errors.js";
import type { DerivedMetricSource, MetricPoint } from "../measurements.js";
import type { ChargingSession, ChargingType, OdometerReading, Repositories, UnitOfWork, Vehicle } from "../ports.js";
import type { Settings } from "../settings.js";
import {
  chargingCostReport,
  maintenanceCostReport,
  monthlyBreakdown,
  runningCostReport,
  type ChargingCostReport,
  type DateRange,
  type MaintenanceCostReport,
  type MonthlyRow,
  type RunningCostReport,
} from "./costs.js";
import {
  capacityForCorrection,
  computeCapacityEstimates,
  computeChargerEnergyPerPoint,
  computeChargingEfficiency,
  computeEfficiencyWindows,
  medianChargingEfficiency,
  type CapacityEstimate,
  type CapacityForCorrection,
  type ChargerEnergyPerPointPoint,
  type ChargingEfficiencyPoint,
  type EfficiencyWindow,
} from "./efficiency.js";
import { computePowerPoints, type PowerPoint } from "./power.js";
import { computeCellSpread, type SpreadPoint } from "./spread.js";

const METRIC_CELL_MIN = "metric-cell-voltage-min";
const METRIC_CELL_MAX = "metric-cell-voltage-max";

interface VehicleData {
  vehicle: Vehicle;
  readings: OdometerReading[];
  sessions: ChargingSession[];
  settings: Settings;
}

async function loadVehicleData(repos: Repositories, vehicle: Vehicle, settings: Settings): Promise<VehicleData> {
  return {
    vehicle,
    settings,
    readings: await repos.odometer.listByVehicle(vehicle.id),
    sessions: await repos.chargingSessions.list(vehicle.id),
  };
}

function efficiencyOf(data: VehicleData): EfficiencyWindow[] {
  return computeEfficiencyWindows({
    readings: data.readings,
    sessions: data.sessions,
    vehicle: data.vehicle,
    settings: data.settings,
  });
}

function capacityOf(data: VehicleData) {
  const estimates = computeCapacityEstimates(data.sessions, data.vehicle, data.settings.capacityMinSocChangePoints);
  return { estimates, forCorrection: capacityForCorrection(estimates, data.vehicle, data.settings.capacityEstimatesForCorrection) };
}

async function spreadOf(repos: Repositories, data: VehicleData): Promise<SpreadPoint[]> {
  const minMeasurements = await repos.measurements.list(data.vehicle.id, METRIC_CELL_MIN);
  const maxMeasurements = await repos.measurements.list(data.vehicle.id, METRIC_CELL_MAX);

  const records = new Map<string, { date: string; odometer: number; socPercent: number | null }>();
  for (const m of [...minMeasurements, ...maxMeasurements]) {
    if (m.serviceRecordId === null || records.has(m.serviceRecordId)) continue;
    const head = await repos.serviceRecords.findHead(m.serviceRecordId);
    if (head) records.set(head.id, { date: head.date, odometer: head.odometer, socPercent: head.socPercent });
  }
  return computeCellSpread({
    minMeasurements,
    maxMeasurements,
    records,
    socTolerancePoints: data.settings.cellSpreadSocTolerancePoints,
  });
}

// ---- derived metric points -----------------------------------------------------------------

function basePoint(): Omit<MetricPoint, "observedAt" | "value" | "odometer"> {
  return {
    source: null,
    method: null,
    phase: null,
    groupLabel: null,
    restState: null,
    socPercent: null,
    temperatureC: null,
    serviceRecordId: null,
    measurementId: null,
  };
}

const KWH = (wh: number) => wh / 1000;

function efficiencyPoints(windows: EfficiencyWindow[], side: "battery" | "charger"): MetricPoint[] {
  return windows.flatMap((w) => {
    const value = side === "battery" ? w.batteryPer100 : w.chargerPer100;
    if (value === null) return [];
    const method =
      w.correction === "corrected"
        ? side === "charger" && w.chargerBasis === "vehicle_median"
          ? "corrected, charging loss from the vehicle's median"
          : "corrected"
        : "uncorrected";
    return [
      {
        ...basePoint(),
        observedAt: w.endAt,
        value,
        odometer: w.endOdometer,
        method,
        socPercent: w.endSocPercent,
        socWindow: { start: w.startSocPercent, end: w.endSocPercent },
        detail: {
          distance: w.distance,
          sessionsWithin: w.sessionsWithin,
          correction: w.correction,
          uncorrectedReason: w.uncorrectedReason,
          capacityKwh: w.capacityWh === null ? null : KWH(w.capacityWh),
          capacitySource: w.capacitySource,
        },
      } satisfies MetricPoint,
    ];
  });
}

function capacityPoints(estimates: CapacityEstimate[]): MetricPoint[] {
  return estimates.map((e) => ({
    ...basePoint(),
    observedAt: e.observedAt,
    value: KWH(e.capacityWh),
    odometer: e.odometer,
    method: "estimate from the displayed state of charge",
    socWindow: { start: e.startSocPercent, end: e.endSocPercent },
    detail: { shareOfRatedPercent: e.shareOfRatedPercent, chargingType: e.chargingType, sessionId: e.sessionId },
  }));
}

function chargingEfficiencyPoints(points: ChargingEfficiencyPoint[], type: ChargingType): MetricPoint[] {
  return points
    .filter((p) => p.chargingType === type)
    .map((p) => ({ ...basePoint(), observedAt: p.observedAt, value: p.efficiencyPercent, odometer: p.odometer, detail: { sessionId: p.sessionId } }));
}

function chargerEnergyPerPointPoints(points: ChargerEnergyPerPointPoint[], type: ChargingType): MetricPoint[] {
  return points
    .filter((p) => p.chargingType === type)
    .map((p) => ({
      ...basePoint(),
      observedAt: p.observedAt,
      value: p.kwhPerPoint,
      odometer: p.odometer,
      method: "charger energy divided by the battery level change",
      socWindow: { start: p.startSocPercent, end: p.endSocPercent },
      detail: { sessionId: p.sessionId },
    }));
}

function powerPoints(points: PowerPoint[], type: ChargingType, kind: "average" | "peak"): MetricPoint[] {
  return points.flatMap((p) => {
    if (p.chargingType !== type) return [];
    const value = kind === "average" ? p.averageKw : p.peakKw;
    if (value === null) return [];
    return [
      {
        ...basePoint(),
        observedAt: p.observedAt,
        value,
        odometer: p.odometer,
        socWindow: { start: p.startSocPercent, end: p.endSocPercent },
        detail: { sessionId: p.sessionId },
      } satisfies MetricPoint,
    ];
  });
}

function spreadPoints(points: SpreadPoint[]): MetricPoint[] {
  return points.map((p) => ({
    ...basePoint(),
    observedAt: p.observedAt,
    value: p.spreadVolts,
    odometer: p.odometer,
    socPercent: p.socPercent,
    serviceRecordId: p.serviceRecordId,
    notComparableWithPrevious: p.notComparableWithPrevious,
    socWindow: { start: p.socPercent, end: p.socPercent },
  }));
}

/**
 * Every computed analytic as a derived-metric source, so charts read them like any metric.
 * Each source reads the records it is based on, so a corrected record changes the points.
 */
export const analyticsSources: Record<string, DerivedMetricSource> = {
  energy_efficiency_battery: async ({ repos, vehicle, settings }) =>
    efficiencyPoints(efficiencyOf(await loadVehicleData(repos, vehicle, settings)), "battery"),
  energy_efficiency_charger: async ({ repos, vehicle, settings }) =>
    efficiencyPoints(efficiencyOf(await loadVehicleData(repos, vehicle, settings)), "charger"),
  battery_capacity_estimate: async ({ repos, vehicle, settings }) =>
    capacityPoints(capacityOf(await loadVehicleData(repos, vehicle, settings)).estimates),
  charging_efficiency_ac: async ({ repos, vehicle, settings }) =>
    chargingEfficiencyPoints(computeChargingEfficiency((await loadVehicleData(repos, vehicle, settings)).sessions), "AC"),
  charging_efficiency_dc: async ({ repos, vehicle, settings }) =>
    chargingEfficiencyPoints(computeChargingEfficiency((await loadVehicleData(repos, vehicle, settings)).sessions), "DC"),
  charging_power_average_ac: async ({ repos, vehicle, settings }) =>
    powerPoints(computePowerPoints((await loadVehicleData(repos, vehicle, settings)).sessions), "AC", "average"),
  charging_power_average_dc: async ({ repos, vehicle, settings }) =>
    powerPoints(computePowerPoints((await loadVehicleData(repos, vehicle, settings)).sessions), "DC", "average"),
  charging_power_peak_ac: async ({ repos, vehicle, settings }) =>
    powerPoints(computePowerPoints((await loadVehicleData(repos, vehicle, settings)).sessions), "AC", "peak"),
  charging_power_peak_dc: async ({ repos, vehicle, settings }) =>
    powerPoints(computePowerPoints((await loadVehicleData(repos, vehicle, settings)).sessions), "DC", "peak"),
  charger_energy_per_point_ac: async ({ repos, vehicle, settings }) =>
    chargerEnergyPerPointPoints(computeChargerEnergyPerPoint((await loadVehicleData(repos, vehicle, settings)).sessions, settings.capacityMinSocChangePoints), "AC"),
  charger_energy_per_point_dc: async ({ repos, vehicle, settings }) =>
    chargerEnergyPerPointPoints(computeChargerEnergyPerPoint((await loadVehicleData(repos, vehicle, settings)).sessions, settings.capacityMinSocChangePoints), "DC"),
  cell_voltage_spread: async ({ repos, vehicle, settings }) =>
    spreadPoints(await spreadOf(repos, await loadVehicleData(repos, vehicle, settings))),
};

// ---- service -------------------------------------------------------------------------------

export interface AnalyticsServiceDeps {
  uow: UnitOfWork;
  getSettings: () => Promise<Settings>;
}

export interface EfficiencyResult {
  windows: EfficiencyWindow[];
  /** The capacity the stored-energy correction used, if any. */
  capacity: CapacityForCorrection | null;
  /** The vehicle's typical battery-over-charger ratio, used when a window has no charging in it. */
  medianChargingEfficiency: number | null;
}

export interface CapacityResult {
  /** Always an estimate based on the displayed state of charge, never a state-of-health figure. */
  kind: "estimate";
  estimates: CapacityEstimate[];
  forCorrection: CapacityForCorrection | null;
}

export interface ChargingEfficiencyResult {
  ac: ChargingEfficiencyPoint[];
  dc: ChargingEfficiencyPoint[];
}

export interface ChargingPowerResult {
  ac: PowerPoint[];
  dc: PowerPoint[];
}

export interface MonthlyBreakdownResult {
  range: DateRange;
  distanceUnit: Vehicle["distanceUnit"];
  rows: MonthlyRow[];
}

export function createAnalyticsService(deps: AnalyticsServiceDeps) {
  /** Loads what an analysis needs inside one transaction, with settings read first. */
  async function withData<T>(
    vehicleId: string,
    analyse: (data: VehicleData, repos: Repositories) => Promise<T> | T,
  ): Promise<T> {
    const settings = await deps.getSettings();
    return deps.uow.run(async (repos) => {
      const vehicle = await repos.vehicles.findById(vehicleId);
      if (!vehicle) throw new NotFoundError("Vehicle", vehicleId);
      return analyse(await loadVehicleData(repos, vehicle, settings), repos);
    });
  }

  return {
    /** Energy efficiency over odometer windows, battery-side and charger-side, with how each was worked out. */
    async efficiency(vehicleId: string): Promise<EfficiencyResult> {
      return withData(vehicleId, (data) => ({
        windows: efficiencyOf(data),
        capacity: capacityOf(data).forCorrection,
        // Shown as "charging efficiency", so only sessions whose battery energy was read from the car count.
        medianChargingEfficiency: medianChargingEfficiency(data.sessions, { measuredOnly: true }),
      }));
    },

    async capacity(vehicleId: string): Promise<CapacityResult> {
      return withData(vehicleId, (data) => ({ kind: "estimate" as const, ...capacityOf(data) }));
    },

    async chargingEfficiency(vehicleId: string): Promise<ChargingEfficiencyResult> {
      return withData(vehicleId, (data) => {
        const points = computeChargingEfficiency(data.sessions);
        return { ac: points.filter((p) => p.chargingType === "AC"), dc: points.filter((p) => p.chargingType === "DC") };
      });
    },

    async chargingPower(vehicleId: string): Promise<ChargingPowerResult> {
      return withData(vehicleId, (data) => {
        const points = computePowerPoints(data.sessions);
        return { ac: points.filter((p) => p.chargingType === "AC"), dc: points.filter((p) => p.chargingType === "DC") };
      });
    },

    async chargerEnergyPerPoint(vehicleId: string): Promise<ChargerEnergyPerPointPoint[]> {
      return withData(vehicleId, (data) => computeChargerEnergyPerPoint(data.sessions, data.settings.capacityMinSocChangePoints));
    },

    async cellVoltageSpread(vehicleId: string): Promise<SpreadPoint[]> {
      return withData(vehicleId, (data, repos) => spreadOf(repos, data));
    },

    async chargingCosts(vehicleId: string, range: DateRange): Promise<ChargingCostReport> {
      return withData(vehicleId, (data) =>
        chargingCostReport({ sessions: data.sessions, readings: data.readings, range, distanceUnit: data.vehicle.distanceUnit }),
      );
    },

    async maintenanceCosts(vehicleId: string, range: DateRange): Promise<MaintenanceCostReport> {
      return withData(vehicleId, async (_data, repos) =>
        maintenanceCostReport({ records: await repos.serviceRecords.listHeads(vehicleId), range }),
      );
    },

    async runningCost(vehicleId: string, range: DateRange): Promise<RunningCostReport> {
      return withData(vehicleId, async (data, repos) =>
        runningCostReport(
          chargingCostReport({ sessions: data.sessions, readings: data.readings, range, distanceUnit: data.vehicle.distanceUnit }),
          maintenanceCostReport({ records: await repos.serviceRecords.listHeads(vehicleId), range }),
        ),
      );
    },

    /** One row per month in the range; a month with nothing to report shows its values as absent, not zero. */
    async monthlyBreakdown(vehicleId: string, range: DateRange): Promise<MonthlyBreakdownResult> {
      return withData(vehicleId, async (data, repos) => ({
        range,
        distanceUnit: data.vehicle.distanceUnit,
        rows: monthlyBreakdown({
          range,
          sessions: data.sessions,
          readings: data.readings,
          records: await repos.serviceRecords.listHeads(vehicleId),
          windows: efficiencyOf(data),
        }),
      }));
    },
  };
}

export type AnalyticsService = ReturnType<typeof createAnalyticsService>;
