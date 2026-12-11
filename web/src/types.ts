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

// The shapes the UI reads from the API. Kept small and local: the UI does not import the server code.

export type DistanceUnit = "km" | "mi";

export interface Vehicle {
  id: string;
  name: string;
  make: string;
  model: string;
  year: number;
  distanceUnit: DistanceUnit;
  vin: string | null;
  ratedCapacityWh: number | null;
  status: "active" | "sold" | "retired";
}

export interface Warning {
  code: string;
  message: string;
  details?: Record<string, string | number | null>;
}

export interface FieldIssue {
  field: string;
  message: string;
}

export type DueStatus = "upcoming" | "due_soon" | "overdue";

export type DueEstimate =
  | { kind: "estimated"; averagePerDay: number; daysToDue: number; estimatedDate: string }
  | { kind: "insufficient"; reason: "not_enough_readings" | "no_recent_distance" };

export interface DueItem {
  workTypeId: string;
  workTypeName: string;
  serviceRecordId: string;
  visitDate: string;
  nextDueOdometer: number | null;
  nextDueDate: string | null;
  status: DueStatus;
  decidedBy: "distance" | "date" | null;
  distanceRemaining: number | null;
  daysRemaining: number | null;
  distanceMayBeOutOfDate: boolean;
  estimate: DueEstimate | null;
  expectedDue: { date: string; basis: "date" | "distance_estimate" } | null;
}

export interface DueList {
  items: DueItem[];
  superseded: unknown[];
  badge: number;
}

export interface Reading {
  id: string;
  recordedAt: string;
  value: number;
  socPercent: number | null;
  origin: "manual" | "charging_session" | "service" | "vehicle_status";
}

export interface ChargingSession {
  id: string;
  vehicleId: string;
  startedAt: string;
  durationMinutes: number;
  chargerEnergyWh: number;
  batteryEnergyWh: number;
  /** "from_battery_level" when the car shows only a percentage and the energy was worked out from it. */
  batteryEnergyBasis: "measured" | "from_battery_level";
  odometer: number;
  category: "home" | "public";
  chargingType: "AC" | "DC";
  sourceName: string | null;
  costMinor: number | null;
  currency: string | null;
  startSocPercent: number | null;
  endSocPercent: number | null;
  peakPowerW: number | null;
  temperatureC: number | null;
}

export interface EfficiencyWindow {
  startAt: string;
  endAt: string;
  distance: number;
  correction: "corrected" | "uncorrected";
  uncorrectedReason: "soc_missing" | "no_capacity" | null;
  batteryPer100: number;
  chargerPer100: number | null;
  chargerBasis: "window_sessions" | "vehicle_median" | "charged_energy" | null;
}

export interface CapacityEstimate {
  observedAt: string;
  capacityWh: number;
  shareOfRatedPercent: number | null;
  chargingType: "AC" | "DC";
}

export interface Home {
  vehicle: Vehicle;
  due: DueList;
  latestReading: Reading | null;
  latestSoc: LatestSoc | null;
  recentSessions: ChargingSession[];
  snapshot: {
    latestEfficiency: EfficiencyWindow | null;
    efficiencyWindows: number;
    capacity: { capacityWh: number; source: "estimates" | "rated" } | null;
    latestCapacityEstimate: CapacityEstimate | null;
    medianChargingEfficiency: number | null;
    latestChargerEnergyPerPoint: { observedAt: string; chargingType: "AC" | "DC"; kwhPerPoint: number; startSocPercent: number; endSocPercent: number } | null;
    chargerEnergyPerPointCount: number;
  };
}

export interface ChargingSource {
  id: string;
  name: string;
  category: "home" | "public";
  defaultType: "AC" | "DC" | null;
}

export interface RecordWorkType {
  id: string;
  name: string;
  nextDueOdometer: number | null;
  nextDueDate: string | null;
}

export interface ServiceKeyValue {
  id: string;
  key: string;
  valueText: string;
  valueNumber: number | null;
  unit: string | null;
  groupLabel: string | null;
  phase: "before" | "after" | null;
  attachmentId: string | null;
}

export interface Attachment {
  id: string;
  originalName: string;
  mediaType: string;
  sizeBytes: number;
}

export interface ServiceRecord {
  id: string;
  vehicleId: string;
  date: string;
  odometer: number;
  provider: string;
  jobNumber: string | null;
  serviceAdvisor: string | null;
  technician: string | null;
  reportVin: string | null;
  socPercent: number | null;
  notes: string | null;
  costMinor: number | null;
  currency: string | null;
  workTypes: RecordWorkType[];
  keyValues: ServiceKeyValue[];
  attachments: Attachment[];
}

export interface ServiceSuggestions {
  providers: string[];
  keys: string[];
  workTypes: string[];
}

export interface MetricInfo {
  id: string;
  name: string;
  unit: string;
  kind: "measured" | "derived";
  xAxis: "odometer" | "time";
  lowerLimit: number | null;
  upperLimit: number | null;
}

export interface MetricListItem {
  metric: MetricInfo;
  unit: string;
  computed: boolean;
  pointCount: number;
}

export interface MetricPoint {
  observedAt: string;
  value: number;
  odometer: number | null;
  source: string | null;
  method: string | null;
  phase: "before" | "after" | null;
  groupLabel: string | null;
  restState: "at_rest" | "not_at_rest" | null;
  socPercent?: number | null;
  temperatureC?: number | null;
  serviceRecordId: string | null;
  measurementId?: string | null;
}

export interface MetricHistory {
  metric: MetricInfo;
  unit: string;
  points: MetricPoint[];
  computed: boolean;
}

export interface LatestSoc {
  percent: number;
  /** When the level applies: a reading's time, or when the charge ended. */
  recordedAt: string;
  source: "reading" | "charging_session";
}

export interface DashboardCard {
  vehicle: Vehicle;
  latestReading: Reading | null;
  latestSoc: LatestSoc | null;
  dueBadge: number;
  nextDue: DueItem | null;
  lastCharge: ChargingSession | null;
}
