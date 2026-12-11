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

// Application layer: business rules, validation and calculations.
// Depends on nothing but the repository interfaces it declares. It must not import
// from src/adapters or from any database driver (see tests/architecture.test.ts).
export const CORE_MODULE = "core" as const;

export {
  SETTING_DEFINITIONS,
  SETTING_KEYS,
  InvalidSettingError,
  createSettingsService,
  defaultSettings,
  isSettingKey,
  validateSetting,
} from "./settings.js";
export type { SettingKey, Settings, SettingsRepository, SettingsService } from "./settings.js";

export {
  ConflictError,
  NotFoundError,
  OriginOwnedError,
  PackageError,
  RecordsClosedError,
  ValidationError,
  validationErrorFrom,
} from "./errors.js";
export type { FieldIssue } from "./errors.js";
export type { Warning, WriteOptions, WriteResult } from "./result.js";
export type {
  Neighbours,
  OdometerReading,
  OdometerRepository,
  ReadingOrigin,
  Repositories,
  UnitOfWork,
  Vehicle,
  VehicleRepository,
  VehicleStatus,
} from "./ports.js";
export { DISTANCE_UNITS, distanceLabel, efficiencyLabel } from "./units.js";
export type { DistanceUnit } from "./units.js";
export { assertAcceptsRecordDated, datePart } from "./vehicle-rules.js";
export { checkReading } from "./odometer-checks.js";
export { chargeEndedAt, latestBatteryLevel } from "./battery-level.js";
export type { BatteryLevel } from "./battery-level.js";
export {
  createOdometerService,
  removeOriginReading,
  storeReading,
  upsertOriginReading,
} from "./odometer.js";
export type { OdometerContext, OdometerService, OdometerServiceDeps, ReadingInput, ReadingPatch } from "./odometer.js";
export {
  checkSession,
  createChargingService,
  isLikelyDuplicate,
  sourceNameKey,
} from "./charging.js";
export type {
  ChargingService,
  ChargingServiceDeps,
  ChargingSessionInput,
  ChargingSessionPatch,
  ChargingSessionQuery,
} from "./charging.js";
export type {
  ChargingCategory,
  BatteryEnergyBasis,
  ChargingSession,
  ChargingSessionFilters,
  ChargingSource,
  ChargingType,
  StoredChargingSession,
} from "./ports.js";
export {
  createServiceRecordService,
  isLikelyDuplicateService,
  keyKey,
  nameKey,
  parseNumericValue,
  visitTimestamp,
} from "./service-records.js";
export type {
  DeleteServiceRecordOptions,
  KeyValueInput,
  KeyValuePatch,
  ReadingChanges,
  ServiceRecord,
  ServiceRecordEdit,
  ServiceRecordInput,
  ServiceRecordPatch,
  ServiceRecordService,
  ServiceRecordServiceDeps,
} from "./service-records.js";
export { MAX_ATTACHMENT_BYTES, sniffAttachmentKind, validateAttachment } from "./attachments.js";
export type { AttachmentKind, AttachmentUpload, ValidatedAttachment } from "./attachments.js";
export { IntegrityError } from "./errors.js";
export type {
  Attachment,
  AttachmentRepository,
  AttachmentStore,
  KeyValueChange,
  KeyValuePhase,
  ServiceKeyValue,
  ServiceRecordHead,
  StoredServiceRecord,
  WorkType,
} from "./ports.js";
export {
  addDays,
  compareUrgency,
  createDueService,
  daysBetween,
  estimateTimeToDistance,
  evaluateDueItem,
  selectCurrent,
} from "./due.js";
export type {
  DueBasis,
  DueContext,
  DueEstimate,
  DueItem,
  DueList,
  DueReading,
  DueService,
  DueServiceDeps,
  DueSettings,
  DueStatus,
  ExpectedDue,
  SupersededDueItem,
} from "./due.js";
export type { NextDueEntry, RecordWorkType, WorkTypeEntry } from "./ports.js";
export {
  OWN_CHECK_SOURCE,
  SERVICE_SOURCE,
  assertKeyValueUnit,
  createMeasurementService,
  resolveMetricUnit,
  syncKeyValueMeasurement,
  unitsMatch,
} from "./measurements.js";
export type {
  DerivedMetricSource,
  MeasurementInput,
  MeasurementPatch,
  MeasurementService,
  MeasurementServiceDeps,
  MetricHistory,
  MetricInput,
  MetricPatch,
  MetricPoint,
  PromoteKeyInput,
  PromotionResult,
  WeeklyCheckInput,
  WeeklyCheckResult,
} from "./measurements.js";
export type {
  Measurement,
  MeasurementChange,
  MeasurementFilters,
  Metric,
  MetricAxis,
  MetricKind,
  RestState,
} from "./ports.js";
export { median } from "./analytics/stats.js";
export {
  capacityForCorrection,
  computeCapacityEstimates,
  computeChargerEnergyPerPoint,
  computeChargingEfficiency,
  computeEfficiencyWindows,
  medianChargingEfficiency,
} from "./analytics/efficiency.js";
export type {
  CapacityEstimate,
  CapacityForCorrection,
  ChargingEfficiencyPoint,
  EfficiencyInput,
  EfficiencyWindow,
} from "./analytics/efficiency.js";
export { computePowerPoints } from "./analytics/power.js";
export type { PowerPoint } from "./analytics/power.js";
export { computeCellSpread } from "./analytics/spread.js";
export type { SpreadPoint } from "./analytics/spread.js";
export {
  chargingCostReport,
  distanceInRange,
  lastMonths,
  maintenanceCostReport,
  monthOf,
  monthlyBreakdown,
  monthsBetween,
  runningCostReport,
} from "./analytics/costs.js";
export type {
  ChargingCostByCurrency,
  ChargingCostReport,
  CurrencyAmount,
  DateRange,
  MaintenanceCostReport,
  MonthlyRow,
  RunningCostReport,
} from "./analytics/costs.js";
export { analyticsSources, createAnalyticsService } from "./analytics/service.js";
export type {
  AnalyticsService,
  AnalyticsServiceDeps,
  CapacityResult,
  ChargingEfficiencyResult,
  ChargingPowerResult,
  EfficiencyResult,
  MonthlyBreakdownResult,
} from "./analytics/service.js";
export { createVehicleService, sortVehicles } from "./vehicles.js";
export type {
  CloseVehicleInput,
  RegisterVehicleInput,
  UpdateVehicleInput,
  VehicleService,
  VehicleServiceDeps,
} from "./vehicles.js";

export { ACCESS_LEVELS, ACCESS_LEVEL_LABEL, createAgentService, isAccessLevel, levelAllows } from "./agent.js";
export type { AccessLevel, AgentRepository, AgentService, AgentStatus, AuditAction, AuditEntry, AuditPage } from "./agent.js";
