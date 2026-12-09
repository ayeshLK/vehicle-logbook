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

import { z } from "zod";
import {
  ConflictError,
  NotFoundError,
  OriginOwnedError,
  ValidationError,
  validationErrorFrom,
  type FieldIssue,
} from "./errors.js";
import { keyKey, nameKey, visitTimestamp } from "./names.js";
import {
  checkReadingCandidate,
  normalizeTimestamp,
  persistReading,
  type OdometerContext,
} from "./odometer.js";
import type {
  Measurement,
  MeasurementChange,
  MeasurementFilters,
  Metric,
  OdometerReading,
  Repositories,
  ServiceKeyValue,
  ServiceRecordHead,
  UnitOfWork,
  Vehicle,
} from "./ports.js";
import type { Warning, WriteOptions, WriteResult } from "./result.js";
import { socSchema } from "./schemas.js";
import type { Settings } from "./settings.js";
import { assertAcceptsRecordDated } from "./vehicle-rules.js";

/** The source given to measurements that mirror a service key/value. */
export const SERVICE_SOURCE = "garage report";
/** The source given to readings from the weekly check. */
export const OWN_CHECK_SOURCE = "own check";

const METRIC_12V = "metric-12v-battery-voltage";
const METRIC_PACK = "metric-hv-pack-voltage";

// ---- units ---------------------------------------------------------------------------------

function unitKey(unit: string): string {
  return unit.trim().toLowerCase();
}

/** Units are compared as written, ignoring case and surrounding spaces; nothing is ever converted. */
export function unitsMatch(a: string, b: string): boolean {
  return unitKey(a) === unitKey(b);
}

/** A metric's unit for one vehicle: "{distance}" in a derived metric's unit becomes the vehicle's unit. */
export function resolveMetricUnit(metric: Pick<Metric, "unit">, vehicle: Pick<Vehicle, "distanceUnit">): string {
  return metric.unit.replaceAll("{distance}", vehicle.distanceUnit);
}

// ---- schemas -------------------------------------------------------------------------------

const required = (what: string) => z.string({ error: `${what} is required` }).trim().min(1, `${what} is required`);
const text = (what: string, max: number) =>
  z.string({ error: `${what} must be text` }).trim().min(1, `${what} cannot be empty`).max(max, `${what} is too long`);

const limitSchema = z.number({ error: "a limit must be a number" }).finite("a limit must be a finite number");
const axisSchema = z.enum(["odometer", "time"], { error: "x-axis must be odometer or time" });
const phaseSchema = z.enum(["before", "after"], { error: "phase must be before or after" });
const restStateSchema = z.enum(["at_rest", "not_at_rest"], { error: "rest state must be at_rest or not_at_rest" });
const observedAtSchema = z
  .string({ error: "observedAt is required" })
  .refine((v) => z.iso.datetime({ offset: true }).safeParse(v).success, {
    message: "observedAt must be an ISO 8601 date-time",
  });
const valueSchema = z.number({ error: "value is required" }).finite("value must be a finite number");
const odometerSchema = z
  .number({ error: "odometer reading must be a number" })
  .int("odometer reading must be a whole number")
  .min(0, "odometer reading cannot be negative");

export const metricInputSchema = z.object({
  name: required("name").max(80, "name is too long"),
  unit: required("unit").max(30, "unit is too long"),
  xAxis: axisSchema.default("time"),
  lowerLimit: limitSchema.nullable().optional(),
  upperLimit: limitSchema.nullable().optional(),
});

export const metricPatchSchema = z.strictObject({
  name: required("name").max(80, "name is too long").optional(),
  xAxis: axisSchema.optional(),
  lowerLimit: limitSchema.nullable().optional(),
  upperLimit: limitSchema.nullable().optional(),
});

export const measurementInputSchema = z.object({
  /** The metric's id, name or an alias. */
  metric: required("metric"),
  observedAt: observedAtSchema,
  value: valueSchema,
  /** Optional; when given it must be the metric's unit. */
  unit: text("unit", 30).optional(),
  odometer: odometerSchema.optional(),
  serviceRecordId: text("service record", 100).optional(),
  source: text("source", 80).optional(),
  method: text("method", 80).optional(),
  phase: phaseSchema.optional(),
  group: text("group", 80).optional(),
  restState: restStateSchema.optional(),
  socPercent: socSchema.optional(),
  temperatureC: z.number({ error: "temperature must be a number" }).min(-60, "temperature is out of range").max(80, "temperature is out of range").optional(),
});

export const measurementPatchSchema = z.strictObject({
  value: valueSchema.optional(),
  observedAt: observedAtSchema.optional(),
  odometer: odometerSchema.nullable().optional(),
  source: text("source", 80).nullable().optional(),
  method: text("method", 80).nullable().optional(),
  phase: phaseSchema.nullable().optional(),
  group: text("group", 80).nullable().optional(),
  restState: restStateSchema.nullable().optional(),
  socPercent: socSchema.nullable().optional(),
  temperatureC: z.number().min(-60, "temperature is out of range").max(80, "temperature is out of range").nullable().optional(),
});

export const weeklyCheckSchema = z.object({
  recordedAt: observedAtSchema,
  odometer: z
    .number({ error: "odometer reading is required" })
    .int("odometer reading must be a whole number")
    .min(0, "odometer reading cannot be negative"),
  socPercent: socSchema.optional(),
  voltage12V: z.number({ error: "12V voltage must be a number" }).positive("12V voltage must be greater than zero").max(100, "12V voltage is implausibly large").optional(),
  /** Whether the car was at rest when the 12V reading was taken. */
  twelveVoltRestState: restStateSchema.optional(),
  packVoltage: z.number({ error: "pack voltage must be a number" }).positive("pack voltage must be greater than zero").max(2000, "pack voltage is implausibly large").optional(),
});

export type MetricInput = z.input<typeof metricInputSchema>;
export type MetricPatch = z.input<typeof metricPatchSchema>;
export type MeasurementInput = z.input<typeof measurementInputSchema>;
export type MeasurementPatch = z.input<typeof measurementPatchSchema>;
export type WeeklyCheckInput = z.input<typeof weeklyCheckSchema>;

export interface PromoteKeyInput {
  /** The metric's name; defaults to the key as it is most often spelled. */
  name?: string;
  /** Defaults to the unit most often given with the key's values. */
  unit?: string;
  xAxis?: "odometer" | "time";
  lowerLimit?: number | null;
  upperLimit?: number | null;
}

export interface PromotionResult {
  metric: Metric;
  /** Values converted into measurements. */
  converted: number;
  /** Values left as plain key/values, with the reason. */
  skipped: { nonNumeric: number; differentUnit: number };
  skippedTotal: number;
}

/** One reading of a metric, from a measurement or from a computed (derived) source. */
export interface MetricPoint {
  observedAt: string;
  value: number;
  odometer: number | null;
  source: string | null;
  method: string | null;
  phase: "before" | "after" | null;
  groupLabel: string | null;
  restState: "at_rest" | "not_at_rest" | null;
  socPercent: number | null;
  temperatureC: number | null;
  serviceRecordId: string | null;
  /** The recorded measurement behind this point; null for a computed point. */
  measurementId: string | null;
  /** For a computed point: the state-of-charge range it covers, so differing ranges are visible. */
  socWindow?: { start: number | null; end: number | null } | null;
  /** For a computed point: set when it should not be compared directly with the previous point. */
  notComparableWithPrevious?: boolean;
  /** For a computed point: extra facts about how it was worked out. */
  detail?: Record<string, string | number | null>;
}

/** Computes a derived metric's points for one vehicle from the records it is based on. */
export type DerivedMetricSource = (context: {
  vehicle: Vehicle;
  repos: Repositories;
  settings: Settings;
}) => Promise<MetricPoint[]>;

export interface MetricHistory {
  metric: Metric;
  /** The metric's unit for this vehicle. */
  unit: string;
  points: MetricPoint[];
  /** True when the points are computed by the system and cannot be recorded or edited. */
  computed: boolean;
}

function pointFromMeasurement(m: Measurement): MetricPoint {
  return {
    observedAt: m.observedAt,
    value: m.value,
    odometer: m.odometer,
    source: m.source,
    method: m.method,
    phase: m.phase,
    groupLabel: m.groupLabel,
    restState: m.restState,
    socPercent: m.socPercent,
    temperatureC: m.temperatureC,
    serviceRecordId: m.serviceRecordId,
    measurementId: m.id,
  };
}

// ---- key/values mirrored as measurements ---------------------------------------------------

/**
 * Rejects a detail whose key is a metric but whose unit is not the metric's, so a garage value in
 * millivolts is never silently dropped or converted. Details with no unit are taken in the metric's unit.
 */
export async function assertKeyValueUnit(
  repos: Repositories,
  key: string,
  valueNumber: number | null,
  unit: string | null,
): Promise<void> {
  if (valueNumber === null || unit === null) return;
  const metric = await repos.metrics.findByKey(keyKey(key));
  if (!metric || metric.kind !== "measured") return;
  if (!unitsMatch(unit, metric.unit)) {
    throw new ValidationError([
      {
        field: "unit",
        message: `"${key}" is the metric "${metric.name}", measured in ${metric.unit}; the value was given in ${unit}. Enter it in ${metric.unit}.`,
      },
    ]);
  }
}

function mirrorOf(
  metric: Metric,
  record: ServiceRecordHead,
  kv: ServiceKeyValue,
  existing: Measurement | null,
  ids: { newId: () => string; now: () => string },
): Measurement {
  const now = ids.now();
  return {
    id: existing?.id ?? ids.newId(),
    vehicleId: record.vehicleId,
    metricId: metric.id,
    observedAt: visitTimestamp(record.date),
    value: kv.valueNumber as number,
    unit: metric.unit,
    valueText: kv.valueText,
    odometer: record.odometer,
    serviceRecordId: record.id,
    keyValueId: kv.id,
    source: SERVICE_SOURCE,
    method: null,
    phase: kv.phase,
    groupLabel: kv.groupLabel,
    restState: null,
    // The state of charge reported at a visit is the default context for its voltage readings.
    socPercent: unitsMatch(metric.unit, "V") ? record.socPercent : null,
    temperatureC: null,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };
}

/** Removes the measurement that mirrors a key/value, if there is one. */
export async function removeMirroredMeasurement(repos: Repositories, keyValueId: string): Promise<void> {
  const existing = await repos.measurements.findByKeyValueId(keyValueId);
  if (existing) await repos.measurements.delete(existing.id);
}

/**
 * Keeps a key/value and its measurement as one record. A numeric detail whose key is a metric
 * gets exactly one measurement, updated whenever the detail or its visit changes; a detail that
 * no longer qualifies (another key, a non-numeric value) loses it.
 */
export async function syncKeyValueMeasurement(
  ctx: { repos: Repositories; newId: () => string; now: () => string },
  record: ServiceRecordHead,
  kv: ServiceKeyValue,
): Promise<Measurement | null> {
  const metric = await ctx.repos.metrics.findByKey(keyKey(kv.key));
  const qualifies = metric !== null && metric.kind === "measured" && kv.valueNumber !== null;
  const existing = await ctx.repos.measurements.findByKeyValueId(kv.id);

  if (!qualifies) {
    if (existing) await ctx.repos.measurements.delete(existing.id);
    return null;
  }

  // A detail that now belongs to another metric is a different series: start it afresh.
  const keep = existing !== null && existing.metricId === metric.id ? existing : null;
  if (existing && !keep) await ctx.repos.measurements.delete(existing.id);

  const next = mirrorOf(metric, record, kv, keep, ctx);
  if (!keep) {
    await ctx.repos.measurements.insert(next);
    return next;
  }
  if (keep.value !== next.value) {
    await ctx.repos.measurements.insertChange({
      id: ctx.newId(),
      measurementId: keep.id,
      changedAt: next.updatedAt,
      previousValue: keep.value,
      newValue: next.value,
    });
  }
  await ctx.repos.measurements.update(next);
  return next;
}

// ---- services ------------------------------------------------------------------------------

export interface MeasurementServiceDeps {
  uow: UnitOfWork;
  getSettings: () => Promise<Settings>;
  newId: () => string;
  now: () => string;
}

export interface WeeklyCheckResult {
  reading: OdometerReading;
  measurements: Measurement[];
}

function rankSuggestions(candidates: string[], query: string): string[] {
  const q = nameKey(query);
  if (q === "") return candidates;
  const matches = candidates.filter((c) => nameKey(c).includes(q));
  return [...matches.filter((c) => nameKey(c).startsWith(q)), ...matches.filter((c) => !nameKey(c).startsWith(q))];
}

function limitsOrder(lower: number | null, upper: number | null): FieldIssue[] {
  return lower !== null && upper !== null && lower > upper
    ? [{ field: "lowerLimit", message: "the lower limit cannot be above the upper limit" }]
    : [];
}

export function createMeasurementService(deps: MeasurementServiceDeps) {
  const derivedSources = new Map<string, DerivedMetricSource>();

  async function requireVehicle(repos: Repositories, id: string): Promise<Vehicle> {
    const vehicle = await repos.vehicles.findById(id);
    if (!vehicle) throw new NotFoundError("Vehicle", id);
    return vehicle;
  }

  /** A metric by id, name or alias. */
  async function resolveMetric(repos: Repositories, reference: string): Promise<Metric> {
    const metric = (await repos.metrics.findById(reference)) ?? (await repos.metrics.findByKey(nameKey(reference)));
    if (!metric) throw new NotFoundError("Metric", reference);
    return metric;
  }

  function assertRecordable(metric: Metric): void {
    if (metric.kind === "derived") {
      throw new ValidationError([
        { field: "metric", message: `"${metric.name}" is computed by the system; measurements cannot be recorded against it` },
      ]);
    }
  }

  function linkedMeasurementError(): OriginOwnedError {
    return new OriginOwnedError(
      "service_key_value",
      "This measurement mirrors a detail on a service record. Edit or delete it on the service record instead.",
    );
  }

  const metrics = {
    async list(): Promise<Metric[]> {
      return deps.uow.run((repos) => repos.metrics.list());
    },

    async get(reference: string): Promise<Metric> {
      return deps.uow.run((repos) => resolveMetric(repos, reference));
    },

    /** Defines a new measured metric. It is usable at once; nothing else needs to change. */
    async define(input: MetricInput): Promise<Metric> {
      const parsed = metricInputSchema.safeParse(input);
      if (!parsed.success) throw validationErrorFrom(parsed.error);
      const data = parsed.data;
      const lower = data.lowerLimit ?? null;
      const upper = data.upperLimit ?? null;
      const issues = limitsOrder(lower, upper);
      if (issues.length > 0) throw new ValidationError(issues);

      return deps.uow.run(async (repos) => {
        const key = nameKey(data.name);
        if (await repos.metrics.keyTaken(key)) throw new ConflictError(`A metric named "${data.name}" already exists.`);
        const now = deps.now();
        const metric: Metric = {
          id: deps.newId(),
          name: data.name.replace(/\s+/g, " "),
          nameKey: key,
          unit: data.unit,
          kind: "measured",
          xAxis: data.xAxis,
          lowerLimit: lower,
          upperLimit: upper,
          builtin: false,
          derivedKey: null,
          createdAt: now,
          updatedAt: now,
        };
        await repos.metrics.insert(metric);
        return metric;
      });
    },

    /** Changes a metric's name (not a built-in's), preferred axis or limits. The unit is fixed once defined. */
    async update(reference: string, patch: MetricPatch): Promise<Metric> {
      const parsed = metricPatchSchema.safeParse(patch);
      if (!parsed.success) throw validationErrorFrom(parsed.error);
      const changes = parsed.data;

      return deps.uow.run(async (repos) => {
        const metric = await resolveMetric(repos, reference);
        if (changes.name !== undefined && metric.builtin) {
          throw new ConflictError(`"${metric.name}" is built in; its name cannot be changed.`);
        }

        const lower = changes.lowerLimit === undefined ? metric.lowerLimit : changes.lowerLimit;
        const upper = changes.upperLimit === undefined ? metric.upperLimit : changes.upperLimit;
        const issues = limitsOrder(lower, upper);
        if (issues.length > 0) throw new ValidationError(issues);

        let name = metric.name;
        let key = metric.nameKey;
        if (changes.name !== undefined) {
          const newKey = nameKey(changes.name);
          const clash = await repos.metrics.findByKey(newKey);
          if (clash && clash.id !== metric.id) throw new ConflictError(`A metric named "${changes.name}" already exists.`);
          name = changes.name.replace(/\s+/g, " ");
          key = newKey;
        }

        const updated: Metric = {
          ...metric,
          name,
          nameKey: key,
          xAxis: changes.xAxis ?? metric.xAxis,
          lowerLimit: lower,
          upperLimit: upper,
          updatedAt: deps.now(),
        };
        await repos.metrics.update(updated);
        return updated;
      });
    },

    /** Makes a computed analytic's values available to charts. Used by the analytics modules. */
    registerDerivedSource(derivedKey: string, source: DerivedMetricSource): void {
      derivedSources.set(derivedKey, source);
    },

    /**
     * Promotes a key/value key to a metric: its numeric history becomes measurements, keeping
     * group and phase, and later details with that key become measurements automatically.
     * Values that cannot be converted stay as plain details and are counted by reason.
     */
    async promoteKey(key: string, input: PromoteKeyInput = {}): Promise<PromotionResult> {
      const identity = keyKey(key);
      if (identity === "") throw new ValidationError([{ field: "key", message: "key is required" }]);

      return deps.uow.run(async (repos) => {
        const keyValues = await repos.keyValues.listByKey(identity);
        if (keyValues.length === 0) throw new NotFoundError("Key", key);

        const already = await repos.metrics.findByKey(identity);
        if (already) throw new ConflictError(`"${key}" is already the metric "${already.name}".`);

        const name = (input.name ?? keyValues[0]!.key).replace(/\s+/g, " ").trim();
        const nameIdentity = nameKey(name);
        if (name === "") throw new ValidationError([{ field: "name", message: "name is required" }]);
        if (await repos.metrics.keyTaken(nameIdentity)) throw new ConflictError(`A metric named "${name}" already exists.`);

        let unit = input.unit?.trim();
        if (unit === undefined || unit === "") {
          const counts = new Map<string, { unit: string; n: number }>();
          for (const kv of keyValues) {
            if (kv.valueNumber === null || kv.unit === null) continue;
            const entry = counts.get(unitKey(kv.unit)) ?? { unit: kv.unit, n: 0 };
            entry.n += 1;
            counts.set(unitKey(kv.unit), entry);
          }
          const best = [...counts.values()].sort((a, b) => b.n - a.n)[0];
          if (!best) {
            throw new ValidationError([
              { field: "unit", message: "none of the values has a unit; say which unit this metric is measured in" },
            ]);
          }
          unit = best.unit;
        }

        const lower = input.lowerLimit ?? null;
        const upper = input.upperLimit ?? null;
        const issues = limitsOrder(lower, upper);
        if (issues.length > 0) throw new ValidationError(issues);

        const now = deps.now();
        const metric: Metric = {
          id: deps.newId(),
          name,
          nameKey: nameIdentity,
          unit,
          kind: "measured",
          xAxis: input.xAxis ?? "time",
          lowerLimit: lower,
          upperLimit: upper,
          builtin: false,
          derivedKey: null,
          createdAt: now,
          updatedAt: now,
        };
        await repos.metrics.insert(metric);
        // Details keep matching the key they were entered under, even if the metric is named differently.
        if (nameIdentity !== identity) await repos.metrics.addAlias(metric.id, identity);

        let converted = 0;
        const skipped = { nonNumeric: 0, differentUnit: 0 };
        for (const kv of keyValues) {
          if (kv.valueNumber === null) {
            skipped.nonNumeric += 1;
            continue;
          }
          if (kv.unit !== null && !unitsMatch(kv.unit, metric.unit)) {
            skipped.differentUnit += 1;
            continue;
          }
          const record = await repos.serviceRecords.findHead(kv.serviceRecordId);
          if (!record) continue;
          await syncKeyValueMeasurement({ repos, newId: deps.newId, now: deps.now }, record, kv);
          converted += 1;
        }

        return { metric, converted, skipped, skippedTotal: skipped.nonNumeric + skipped.differentUnit };
      });
    },

    /**
     * A vehicle's readings of one metric: recorded measurements, or the computed points of a
     * derived metric, so charts treat every metric the same way.
     */
    async history(vehicleId: string, reference: string, filters: MeasurementFilters = {}): Promise<MetricHistory> {
      const settings = await deps.getSettings();
      return deps.uow.run(async (repos) => {
        const vehicle = await requireVehicle(repos, vehicleId);
        const metric = await resolveMetric(repos, reference);
        const unit = resolveMetricUnit(metric, vehicle);

        if (metric.kind === "measured") {
          const rows = await repos.measurements.list(vehicleId, metric.id, filters);
          return { metric, unit, points: rows.map(pointFromMeasurement), computed: false };
        }

        const source = metric.derivedKey ? derivedSources.get(metric.derivedKey) : undefined;
        let points = source ? await source({ vehicle, repos, settings }) : [];
        if (filters.from !== undefined) points = points.filter((p) => p.observedAt >= filters.from!);
        if (filters.to !== undefined) points = points.filter((p) => p.observedAt <= filters.to!);
        if (filters.source !== undefined) points = points.filter((p) => p.source === filters.source);
        return { metric, unit, points, computed: true };
      });
    },
  };

  const measurements = {
    /** Records a measurement. Its unit must be the metric's; nothing is converted. */
    async record(vehicleId: string, input: MeasurementInput): Promise<Measurement> {
      const parsed = measurementInputSchema.safeParse(input);
      if (!parsed.success) throw validationErrorFrom(parsed.error);
      const data = parsed.data;

      return deps.uow.run(async (repos) => {
        const vehicle = await requireVehicle(repos, vehicleId);
        const metric = await resolveMetric(repos, data.metric);
        assertRecordable(metric);

        if (data.unit !== undefined && !unitsMatch(data.unit, metric.unit)) {
          throw new ValidationError([
            { field: "unit", message: `"${metric.name}" is measured in ${metric.unit}, not ${data.unit}; enter the value in ${metric.unit}` },
          ]);
        }

        const observedAt = normalizeTimestamp(data.observedAt);
        assertAcceptsRecordDated(vehicle, observedAt);

        if (data.serviceRecordId !== undefined) {
          const record = await repos.serviceRecords.findHead(data.serviceRecordId);
          if (!record) throw new NotFoundError("Service record", data.serviceRecordId);
          if (record.vehicleId !== vehicleId) {
            throw new ValidationError([{ field: "serviceRecordId", message: "that service record belongs to another vehicle" }]);
          }
        }

        const now = deps.now();
        const measurement: Measurement = {
          id: deps.newId(),
          vehicleId,
          metricId: metric.id,
          observedAt,
          value: data.value,
          unit: metric.unit,
          valueText: null,
          odometer: data.odometer ?? null,
          serviceRecordId: data.serviceRecordId ?? null,
          keyValueId: null,
          source: data.source ?? null,
          method: data.method ?? null,
          phase: data.phase ?? null,
          groupLabel: data.group ?? null,
          restState: data.restState ?? null,
          socPercent: data.socPercent ?? null,
          temperatureC: data.temperatureC ?? null,
          createdAt: now,
          updatedAt: now,
        };
        await repos.measurements.insert(measurement);
        return measurement;
      });
    },

    /**
     * Corrects a measurement. A changed value keeps the old one in the history. A measurement that
     * mirrors a service detail is changed on the service record, not here.
     */
    async correct(measurementId: string, patch: MeasurementPatch): Promise<Measurement> {
      const parsed = measurementPatchSchema.safeParse(patch);
      if (!parsed.success) throw validationErrorFrom(parsed.error);
      const changes = parsed.data;

      return deps.uow.run(async (repos) => {
        const current = await repos.measurements.findById(measurementId);
        if (!current) throw new NotFoundError("Measurement", measurementId);
        if (current.keyValueId !== null) throw linkedMeasurementError();

        const vehicle = await requireVehicle(repos, current.vehicleId);
        const observedAt = changes.observedAt ? normalizeTimestamp(changes.observedAt) : current.observedAt;
        assertAcceptsRecordDated(vehicle, observedAt);

        const now = deps.now();
        const updated: Measurement = {
          ...current,
          observedAt,
          value: changes.value ?? current.value,
          odometer: changes.odometer === undefined ? current.odometer : changes.odometer,
          source: changes.source === undefined ? current.source : changes.source,
          method: changes.method === undefined ? current.method : changes.method,
          phase: changes.phase === undefined ? current.phase : changes.phase,
          groupLabel: changes.group === undefined ? current.groupLabel : changes.group,
          restState: changes.restState === undefined ? current.restState : changes.restState,
          socPercent: changes.socPercent === undefined ? current.socPercent : changes.socPercent,
          temperatureC: changes.temperatureC === undefined ? current.temperatureC : changes.temperatureC,
          updatedAt: now,
        };

        if (updated.value !== current.value) {
          await repos.measurements.insertChange({
            id: deps.newId(),
            measurementId,
            changedAt: now,
            previousValue: current.value,
            newValue: updated.value,
          });
        }
        await repos.measurements.update(updated);
        return updated;
      });
    },

    /** Deletes a measurement that was recorded on its own. */
    async remove(measurementId: string): Promise<void> {
      await deps.uow.run(async (repos) => {
        const current = await repos.measurements.findById(measurementId);
        if (!current) throw new NotFoundError("Measurement", measurementId);
        if (current.keyValueId !== null) throw linkedMeasurementError();
        await repos.measurements.delete(measurementId);
      });
    },

    async get(measurementId: string): Promise<Measurement> {
      return deps.uow.run(async (repos) => {
        const found = await repos.measurements.findById(measurementId);
        if (!found) throw new NotFoundError("Measurement", measurementId);
        return found;
      });
    },

    /** The measurement that mirrors a service detail, if it has one. */
    async forKeyValue(keyValueId: string): Promise<Measurement | null> {
      return deps.uow.run((repos) => repos.measurements.findByKeyValueId(keyValueId));
    },

    /** Earlier values of a measurement, oldest first. */
    async changes(measurementId: string): Promise<MeasurementChange[]> {
      return deps.uow.run(async (repos) => {
        if (!(await repos.measurements.findById(measurementId))) throw new NotFoundError("Measurement", measurementId);
        return repos.measurements.changesOf(measurementId);
      });
    },

    /** Source names used before that match what has been typed. */
    async suggestSources(query: string): Promise<string[]> {
      return rankSuggestions(await deps.uow.run((repos) => repos.measurements.sources()), query);
    },

    /**
     * One entry for a routine check: an odometer reading with optional state of charge, 12V and
     * pack voltage. The reading goes through the usual odometer checks; if it needs confirmation
     * nothing is stored, readings included, until the call is repeated with confirm.
     */
    async weeklyCheck(
      vehicleId: string,
      input: WeeklyCheckInput,
      options: WriteOptions = {},
    ): Promise<WriteResult<WeeklyCheckResult>> {
      const parsed = weeklyCheckSchema.safeParse(input);
      if (!parsed.success) throw validationErrorFrom(parsed.error);
      const data = parsed.data;
      const recordedAt = normalizeTimestamp(data.recordedAt);

      const settings = await deps.getSettings();
      return deps.uow.run(async (repos): Promise<WriteResult<WeeklyCheckResult>> => {
        const vehicle = await requireVehicle(repos, vehicleId);
        const ctx: OdometerContext = { repos, settings, newId: deps.newId, now: deps.now };

        const warnings: Warning[] = await checkReadingCandidate(ctx, vehicle, { recordedAt, value: data.odometer });
        if (warnings.length > 0 && !options.confirm) return { status: "needs_confirmation", warnings };

        const reading = await persistReading(
          ctx,
          vehicle,
          { recordedAt, value: data.odometer, socPercent: data.socPercent ?? null, origin: "manual", originId: null },
          warnings,
        );

        const created: Measurement[] = [];
        const add = async (metricId: string, value: number, context: Pick<Measurement, "restState" | "socPercent">) => {
          const metric = await repos.metrics.findById(metricId);
          if (!metric) throw new Error(`Built-in metric ${metricId} is missing`);
          const now = deps.now();
          const measurement: Measurement = {
            id: deps.newId(),
            vehicleId,
            metricId: metric.id,
            observedAt: recordedAt,
            value,
            unit: metric.unit,
            valueText: null,
            odometer: data.odometer,
            serviceRecordId: null,
            keyValueId: null,
            source: OWN_CHECK_SOURCE,
            method: null,
            phase: null,
            groupLabel: null,
            restState: context.restState,
            socPercent: context.socPercent,
            temperatureC: null,
            createdAt: now,
            updatedAt: now,
          };
          await repos.measurements.insert(measurement);
          created.push(measurement);
        };

        if (data.voltage12V !== undefined) {
          await add(METRIC_12V, data.voltage12V, { restState: data.twelveVoltRestState ?? null, socPercent: null });
        }
        if (data.packVoltage !== undefined) {
          // Pack voltage only means something next to the state of charge it was read at.
          await add(METRIC_PACK, data.packVoltage, { restState: null, socPercent: data.socPercent ?? null });
        }

        return { status: "stored", value: { reading, measurements: created }, confirmedWarnings: warnings };
      });
    },
  };

  return { metrics, measurements };
}

export type MeasurementService = ReturnType<typeof createMeasurementService>;
