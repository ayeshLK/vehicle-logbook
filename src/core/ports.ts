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

import type { DistanceUnit } from "./units.js";

export type VehicleStatus = "active" | "sold" | "retired";

export interface Vehicle {
  id: string;
  name: string;
  make: string;
  model: string;
  year: number;
  powertrain: "EV";
  distanceUnit: DistanceUnit;
  vin: string | null;
  /** Rated battery capacity in watt-hours (51 kWh is 51000). */
  ratedCapacityWh: number | null;
  status: VehicleStatus;
  /** Date (YYYY-MM-DD) the vehicle was sold or retired; null while active. */
  statusDate: string | null;
  createdAt: string;
  updatedAt: string;
}

export type ReadingOrigin = "manual" | "charging_session" | "service" | "vehicle_status";

export interface OdometerReading {
  id: string;
  vehicleId: string;
  /** UTC ISO 8601 timestamp. */
  recordedAt: string;
  /** Whole distance units, in the vehicle's unit. */
  value: number;
  socPercent: number | null;
  origin: ReadingOrigin;
  /** Id of the record that owns this reading; null for manual readings. */
  originId: string | null;
  confirmedDespiteWarning: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface VehicleRepository {
  insert(vehicle: Vehicle): Promise<void>;
  update(vehicle: Vehicle): Promise<void>;
  findById(id: string): Promise<Vehicle | null>;
  list(): Promise<Vehicle[]>;
}

export interface Neighbours {
  /** Latest reading at or before the timestamp. */
  before: OdometerReading | null;
  /** Earliest reading after the timestamp. */
  after: OdometerReading | null;
}

export interface OdometerRepository {
  insert(reading: OdometerReading): Promise<void>;
  update(reading: OdometerReading): Promise<void>;
  delete(id: string): Promise<void>;
  findById(id: string): Promise<OdometerReading | null>;
  findByOrigin(origin: ReadingOrigin, originId: string): Promise<OdometerReading | null>;
  /** All readings for a vehicle, oldest first. */
  listByVehicle(vehicleId: string): Promise<OdometerReading[]>;
  neighbours(vehicleId: string, recordedAt: string, excludeId?: string): Promise<Neighbours>;
  count(vehicleId: string): Promise<number>;
  latest(vehicleId: string): Promise<OdometerReading | null>;
}

export type ChargingCategory = "home" | "public";
export type ChargingType = "AC" | "DC";

/** A named place or network ("Home wallbox", "Network X") that supplies defaults to sessions. */
export interface ChargingSource {
  id: string;
  name: string;
  /** Lower-cased, trimmed name used to keep names unique regardless of case. */
  nameKey: string;
  category: ChargingCategory;
  defaultType: ChargingType | null;
  createdAt: string;
  updatedAt: string;
}

export type BatteryEnergyBasis = "measured" | "from_battery_level";

export interface ChargingSession {
  id: string;
  vehicleId: string;
  /** UTC ISO 8601 start time. */
  startedAt: string;
  durationMinutes: number;
  /** Energy delivered by the charger, in watt-hours (38.5 kWh is 38500). */
  chargerEnergyWh: number;
  /**
   * Energy that reached the battery, in watt-hours. Either read from the vehicle ("measured") or, when the vehicle
   * shows only a battery percentage, worked out from the percentage change and the rated capacity ("from_battery_level").
   */
  batteryEnergyWh: number;
  batteryEnergyBasis: BatteryEnergyBasis;
  /** Odometer reading at the session, held in the vehicle's odometer history. */
  odometer: number;
  category: ChargingCategory;
  chargingType: ChargingType;
  sourceId: string | null;
  sourceName: string | null;
  /** Cost in minor units of `currency` (18,500.00 is 1850000); both set or both null. */
  costMinor: number | null;
  currency: string | null;
  peakPowerW: number | null;
  startSocPercent: number | null;
  endSocPercent: number | null;
  temperatureC: number | null;
  confirmedDespiteWarning: boolean;
  createdAt: string;
  updatedAt: string;
}

/** A session as stored; its odometer lives in the odometer history and its source name on the source. */
export type StoredChargingSession = Omit<ChargingSession, "odometer" | "sourceName">;

export interface ChargingSessionFilters {
  /** Inclusive lower bound on the start time (UTC ISO). */
  from?: string;
  /** Inclusive upper bound on the start time (UTC ISO). */
  to?: string;
  sourceId?: string;
  category?: ChargingCategory;
  chargingType?: ChargingType;
}

export interface ChargingSourceRepository {
  insert(source: ChargingSource): Promise<void>;
  update(source: ChargingSource): Promise<void>;
  findById(id: string): Promise<ChargingSource | null>;
  findByNameKey(nameKey: string): Promise<ChargingSource | null>;
  list(): Promise<ChargingSource[]>;
}

export interface ChargingSessionRepository {
  insert(session: StoredChargingSession): Promise<void>;
  update(session: StoredChargingSession): Promise<void>;
  delete(id: string): Promise<void>;
  findById(id: string): Promise<ChargingSession | null>;
  /** Newest first. */
  list(vehicleId: string, filters?: ChargingSessionFilters): Promise<ChargingSession[]>;
  /** Sessions for the vehicle that started within the inclusive window, for duplicate detection. */
  startedBetween(vehicleId: string, from: string, to: string, excludeId?: string): Promise<ChargingSession[]>;
}

/** A kind of work done at a visit (service, wheel alignment, ...). A managed list the owner can extend. */
export interface WorkType {
  id: string;
  name: string;
  nameKey: string;
  createdAt: string;
}

export type KeyValuePhase = "before" | "after";

/** A service record as stored. Its odometer lives in the odometer history. */
export interface StoredServiceRecord {
  id: string;
  vehicleId: string;
  /** Date of the visit (YYYY-MM-DD). */
  date: string;
  provider: string;
  jobNumber: string | null;
  serviceAdvisor: string | null;
  technician: string | null;
  /** The VIN as printed on the report, which may differ from the registered vehicle's. */
  reportVin: string | null;
  /** State of charge reported at the visit, in percent. */
  socPercent: number | null;
  /** Free text, kept exactly as entered. */
  notes: string | null;
  costMinor: number | null;
  currency: string | null;
  confirmedDespiteWarning: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ServiceRecordHead extends StoredServiceRecord {
  odometer: number;
}

/** A free-form detail from a visit: "tread front left" = "5.2" mm. */
export interface ServiceKeyValue {
  id: string;
  serviceRecordId: string;
  /** Spelling kept consistent with earlier uses of the same key. */
  key: string;
  /** The value exactly as entered. */
  valueText: string;
  /** The value as a number when the text is one, otherwise null. */
  valueNumber: number | null;
  unit: string | null;
  groupLabel: string | null;
  phase: KeyValuePhase | null;
  /** The attachment this value was taken from, if the owner linked one. */
  attachmentId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface KeyValueChange {
  id: string;
  keyValueId: string;
  changedAt: string;
  previousValueText: string;
  previousUnit: string | null;
  newValueText: string;
  newUnit: string | null;
}

export interface Attachment {
  id: string;
  /** The record it belongs to; null for a kept attachment whose record was deleted. */
  serviceRecordId: string | null;
  originalName: string;
  mediaType: string;
  sizeBytes: number;
  checksumSha256: string;
  /** Name of the file in the attachment store. */
  storageName: string;
  createdAt: string;
}

/** A work type as it appears on one visit, with the garage's next-due values for it. */
export interface RecordWorkType extends WorkType {
  /** Odometer reading at which this work is next due, if the garage gave one. */
  nextDueOdometer: number | null;
  /** Date (YYYY-MM-DD) on which this work is next due, if the garage gave one. */
  nextDueDate: string | null;
}

/** One work type on one visit with a next-due value, as the due list reads them. */
export interface NextDueEntry {
  serviceRecordId: string;
  visitDate: string;
  recordCreatedAt: string;
  workTypeId: string;
  workTypeName: string;
  nextDueOdometer: number | null;
  nextDueDate: string | null;
}

export interface WorkTypeEntry {
  workTypeId: string;
  nextDueOdometer: number | null;
  nextDueDate: string | null;
}

export interface WorkTypeRepository {
  insert(workType: WorkType): Promise<void>;
  findByNameKey(nameKey: string): Promise<WorkType | null>;
  list(): Promise<WorkType[]>;
  /** The work types on a record with their next-due values, ordered by name. */
  forRecord(serviceRecordId: string): Promise<RecordWorkType[]>;
}

export interface ServiceRecordRepository {
  insert(record: StoredServiceRecord): Promise<void>;
  update(record: StoredServiceRecord): Promise<void>;
  /** Removes the record row and its work-type entries. Dependents are removed by the caller first. */
  delete(id: string): Promise<void>;
  findHead(id: string): Promise<ServiceRecordHead | null>;
  /** A vehicle's records, newest visit first. */
  listHeads(vehicleId: string): Promise<ServiceRecordHead[]>;
  /** Records for the vehicle on one date, for duplicate detection. */
  onDate(vehicleId: string, date: string, excludeId?: string): Promise<ServiceRecordHead[]>;
  /** Every provider name used so far. */
  providers(): Promise<string[]>;
  /** Replaces the work types on a record, with their next-due values. */
  setWorkTypes(serviceRecordId: string, entries: WorkTypeEntry[]): Promise<void>;
  /** Every work type on every visit of the vehicle that has a next-due odometer or date. */
  nextDueEntries(vehicleId: string): Promise<NextDueEntry[]>;
}

export interface KeyValueRepository {
  insert(keyValue: ServiceKeyValue, position: number): Promise<void>;
  update(keyValue: ServiceKeyValue): Promise<void>;
  /** Removes the key/value and its change history. */
  delete(id: string): Promise<void>;
  findById(id: string): Promise<ServiceKeyValue | null>;
  /** In the order they were added. */
  listByRecord(serviceRecordId: string): Promise<ServiceKeyValue[]>;
  /** Every detail, on any record, whose key matches (case- and spacing-insensitively). */
  listByKey(keyIdentity: string): Promise<ServiceKeyValue[]>;
  nextPosition(serviceRecordId: string): Promise<number>;
  /** Removes every key/value on a record, with their change history. */
  deleteByRecord(serviceRecordId: string): Promise<void>;
  insertChange(change: KeyValueChange): Promise<void>;
  /** Oldest change first. */
  changesOf(keyValueId: string): Promise<KeyValueChange[]>;
  /** Every key used so far, in its canonical spelling. */
  keys(): Promise<string[]>;
}

export interface AttachmentRepository {
  insert(attachment: Attachment): Promise<void>;
  setRecord(id: string, serviceRecordId: string | null): Promise<void>;
  findById(id: string): Promise<Attachment | null>;
  listByRecord(serviceRecordId: string): Promise<Attachment[]>;
  listUnlinked(): Promise<Attachment[]>;
  delete(id: string): Promise<void>;
}

/** Where attachment files live. The database holds only their metadata. */
export interface AttachmentStore {
  write(storageName: string, bytes: Uint8Array): Promise<void>;
  read(storageName: string): Promise<Uint8Array>;
  /** Deleting a file that is already gone is not an error. */
  delete(storageName: string): Promise<void>;
  /** The storage names of every file held. Used by the integrity check to find files no record owns. */
  list(): Promise<string[]>;
}

export type MetricKind = "measured" | "derived";
export type MetricAxis = "odometer" | "time";
export type RestState = "at_rest" | "not_at_rest";

/**
 * A kind of reading that can be charted. Metrics are data: adding one needs no schema change.
 * Derived metrics are computed by the system from other records and never recorded.
 */
export interface Metric {
  id: string;
  name: string;
  nameKey: string;
  /**
   * The unit measurements are recorded in. For derived distance-based metrics it contains
   * "{distance}", replaced by the vehicle's distance unit ("kWh/100 {distance}").
   */
  unit: string;
  kind: MetricKind;
  /** The x-axis a chart starts with. */
  xAxis: MetricAxis;
  lowerLimit: number | null;
  upperLimit: number | null;
  /** Provided with the system. Its name, unit and kind cannot be changed. */
  builtin: boolean;
  /** For derived metrics, which computation provides the values. */
  derivedKey: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Measurement {
  id: string;
  vehicleId: string;
  metricId: string;
  /** UTC ISO 8601 observation time. */
  observedAt: string;
  value: number;
  /** Always the metric's unit. */
  unit: string;
  /** The value as written, when it came from a service key/value. */
  valueText: string | null;
  odometer: number | null;
  serviceRecordId: string | null;
  /** The key/value this measurement mirrors, if any. Such a measurement is edited through its service record. */
  keyValueId: string | null;
  source: string | null;
  method: string | null;
  phase: KeyValuePhase | null;
  groupLabel: string | null;
  restState: RestState | null;
  socPercent: number | null;
  temperatureC: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface MeasurementChange {
  id: string;
  measurementId: string;
  changedAt: string;
  previousValue: number;
  newValue: number;
}

export interface MeasurementFilters {
  source?: string;
  /** Inclusive bounds on the observation time (UTC ISO). */
  from?: string;
  to?: string;
}

export interface MetricRepository {
  insert(metric: Metric): Promise<void>;
  update(metric: Metric): Promise<void>;
  findById(id: string): Promise<Metric | null>;
  findByNameKey(nameKey: string): Promise<Metric | null>;
  /** The metric whose name or alias is this key. */
  findByKey(key: string): Promise<Metric | null>;
  list(): Promise<Metric[]>;
  addAlias(metricId: string, aliasKey: string): Promise<void>;
  aliasesOf(metricId: string): Promise<string[]>;
  /** Whether a name or an alias is already taken by some metric. */
  keyTaken(key: string): Promise<boolean>;
}

export interface MeasurementRepository {
  insert(measurement: Measurement): Promise<void>;
  update(measurement: Measurement): Promise<void>;
  /** Removes the measurement and its change history. */
  delete(id: string): Promise<void>;
  findById(id: string): Promise<Measurement | null>;
  findByKeyValueId(keyValueId: string): Promise<Measurement | null>;
  /** A vehicle's measurements of one metric, oldest first. */
  list(vehicleId: string, metricId: string, filters?: MeasurementFilters): Promise<Measurement[]>;
  count(metricId: string): Promise<number>;
  /** Removes the measurements that mirror key/values of a record, with their history. */
  deleteMirroredByRecord(serviceRecordId: string): Promise<void>;
  /** Detaches the record's other measurements from it, keeping them. */
  unlinkRecord(serviceRecordId: string): Promise<void>;
  insertChange(change: MeasurementChange): Promise<void>;
  /** Oldest change first. */
  changesOf(measurementId: string): Promise<MeasurementChange[]>;
  /** Every source name used so far. */
  sources(): Promise<string[]>;
}

/** Everything the core reads and writes. Later groups add their repositories here. */
export interface Repositories {
  vehicles: VehicleRepository;
  odometer: OdometerRepository;
  chargingSources: ChargingSourceRepository;
  chargingSessions: ChargingSessionRepository;
  workTypes: WorkTypeRepository;
  serviceRecords: ServiceRecordRepository;
  keyValues: KeyValueRepository;
  attachments: AttachmentRepository;
  metrics: MetricRepository;
  measurements: MeasurementRepository;
}

/**
 * Runs work in one database transaction. Inside `work`, use only the repositories it is given;
 * calling anything that touches the database outside them would wait on the open transaction.
 */
export interface UnitOfWork {
  run<T>(work: (repos: Repositories) => Promise<T>): Promise<T>;
}
