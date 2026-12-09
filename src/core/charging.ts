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
import { ConflictError, NotFoundError, ValidationError, validationErrorFrom, type FieldIssue } from "./errors.js";
import { checkReadingCandidate, normalizeTimestamp, persistReading, type OdometerContext } from "./odometer.js";
import type {
  BatteryEnergyBasis,
  ChargingCategory,
  ChargingSession,
  ChargingSessionFilters,
  ChargingSource,
  ChargingType,
  Repositories,
  StoredChargingSession,
  UnitOfWork,
  Vehicle,
} from "./ports.js";
import type { Warning, WriteOptions, WriteResult } from "./result.js";
import { amountToMinor, costSchema, socSchema } from "./schemas.js";
import type { Settings } from "./settings.js";

const MS_PER_MINUTE = 60_000;

const startedAtSchema = z
  .string({ error: "startedAt is required" })
  .refine((v) => z.iso.datetime({ offset: true }).safeParse(v).success, {
    message: "startedAt must be an ISO 8601 date-time",
  });

const energyKwh = (what: string) =>
  z
    .number({ error: `${what} is required` })
    .min(0, `${what} cannot be negative`)
    .max(1000, `${what} is implausibly large`);

const categorySchema = z.enum(["home", "public"], { error: "category must be home or public" });
const typeSchema = z.enum(["AC", "DC"], { error: "charging type must be AC or DC" });
const sourceNameSchema = z.string().trim().min(1, "source name cannot be empty").max(80, "source name is too long");

const fields = {
  startedAt: startedAtSchema,
  durationMinutes: z
    .number({ error: "duration is required" })
    .int("duration must be a whole number of minutes")
    .min(1, "duration must be at least 1 minute")
    .max(10_080, "duration is implausibly long"),
  chargerEnergyKwh: energyKwh("charger-side energy"),
  batteryEnergyKwh: energyKwh("energy into the battery"),
  odometer: z
    .number({ error: "odometer reading is required" })
    .int("odometer reading must be a whole number")
    .min(0, "odometer reading cannot be negative"),
  peakPowerKw: z.number({ error: "peak power must be a number" }).positive("peak power must be greater than zero").max(1000),
  temperatureC: z.number({ error: "temperature must be a number" }).min(-60, "temperature is out of range").max(80),
};

export const chargingSessionInputSchema = z.object({
  startedAt: fields.startedAt,
  durationMinutes: fields.durationMinutes,
  chargerEnergyKwh: fields.chargerEnergyKwh,
  /** Optional: many cars show only a battery percentage. Left out, it is worked out from the battery level change. */
  batteryEnergyKwh: fields.batteryEnergyKwh.optional(),
  odometer: fields.odometer,
  category: categorySchema.optional(),
  chargingType: typeSchema.optional(),
  sourceName: sourceNameSchema.optional(),
  cost: costSchema.optional(),
  peakPowerKw: fields.peakPowerKw.optional(),
  startSocPercent: socSchema.optional(),
  endSocPercent: socSchema.optional(),
  temperatureC: fields.temperatureC.optional(),
});

export const chargingSessionPatchSchema = z.strictObject({
  startedAt: fields.startedAt.optional(),
  durationMinutes: fields.durationMinutes.optional(),
  chargerEnergyKwh: fields.chargerEnergyKwh.optional(),
  /** A number sets it as measured; null works it out again from the battery levels. */
  batteryEnergyKwh: fields.batteryEnergyKwh.nullable().optional(),
  odometer: fields.odometer.optional(),
  category: categorySchema.optional(),
  chargingType: typeSchema.optional(),
  sourceName: sourceNameSchema.nullable().optional(),
  cost: costSchema.nullable().optional(),
  peakPowerKw: fields.peakPowerKw.nullable().optional(),
  startSocPercent: socSchema.nullable().optional(),
  endSocPercent: socSchema.nullable().optional(),
  temperatureC: fields.temperatureC.nullable().optional(),
});

export type ChargingSessionInput = z.input<typeof chargingSessionInputSchema>;
export type ChargingSessionPatch = z.input<typeof chargingSessionPatchSchema>;

export interface ChargingSessionQuery {
  /** Inclusive lower bound on the start time (ISO 8601). */
  from?: string;
  /** Inclusive upper bound on the start time (ISO 8601). */
  to?: string;
  /** Name of a named charging source. A name that matches no source returns no sessions. */
  sourceName?: string;
  category?: ChargingCategory;
  chargingType?: ChargingType;
}

export function sourceNameKey(name: string): string {
  return name.trim().toLowerCase();
}

const kwhToWh = (kwh: number) => Math.round(kwh * 1000);
const kwToW = (kw: number) => Math.round(kw * 1000);

type SourceChoice =
  | { kind: "none" }
  | { kind: "existing"; source: ChargingSource }
  | { kind: "new"; name: string };

/** Everything a session is, after defaults from its source have been applied. */
interface Draft {
  startedAt: string;
  durationMinutes: number;
  chargerEnergyWh: number;
  batteryEnergyWh: number;
  batteryEnergyBasis: BatteryEnergyBasis;
  odometer: number;
  category: ChargingCategory;
  chargingType: ChargingType;
  source: SourceChoice;
  costMinor: number | null;
  currency: string | null;
  peakPowerW: number | null;
  startSocPercent: number | null;
  endSocPercent: number | null;
  temperatureC: number | null;
}

export interface ChargingServiceDeps {
  uow: UnitOfWork;
  getSettings: () => Promise<Settings>;
  newId: () => string;
  now: () => string;
}

/** Worked-out battery energy is only questioned when it is clearly off the charger's figure (15% above, or under 60%). */
const DERIVED_ABOVE_CHARGER = 1.15;
const DERIVED_BELOW_CHARGER = 0.6;

/**
 * For cars that show only a battery percentage: the energy into the battery is the change in percentage times the
 * battery's rated capacity. It is an estimate (the percentage is rounded, and real capacity may differ from rated), and
 * the session is marked as such.
 */
function deriveBatteryEnergy(
  vehicle: Pick<Vehicle, "ratedCapacityWh">,
  start: number | null,
  end: number | null,
): { wh: number } | { issues: FieldIssue[] } {
  const issues: FieldIssue[] = [];
  if (start === null) issues.push({ field: "startSocPercent", message: "the battery level before charging is needed when the energy into the battery is not given" });
  if (end === null) issues.push({ field: "endSocPercent", message: "the battery level after charging is needed when the energy into the battery is not given" });
  if (start === null || end === null) return { issues };
  if (end <= start) return { issues: [{ field: "endSocPercent", message: "the battery level after charging must be higher than before when the energy into the battery is not given" }] };
  if (!vehicle.ratedCapacityWh) {
    return { issues: [{ field: "batteryEnergyKwh", message: "give the energy into the battery, or add the battery's rated capacity to the vehicle so it can be worked out from the battery level" }] };
  }
  return { wh: Math.round(((end - start) / 100) * vehicle.ratedCapacityWh) };
}

/** Warnings that belong to the session itself, as opposed to its odometer reading. */
export function checkSession(
  draft: Pick<Draft, "chargerEnergyWh" | "batteryEnergyWh" | "startSocPercent" | "endSocPercent"> & { batteryEnergyBasis?: BatteryEnergyBasis },
  settings: Pick<Settings, "batteryAboveChargerTolerancePercent">,
): Warning[] {
  const warnings: Warning[] = [];

  if (
    draft.startSocPercent !== null &&
    draft.endSocPercent !== null &&
    draft.endSocPercent < draft.startSocPercent
  ) {
    warnings.push({
      code: "soc_end_below_start",
      message: `The charge appears to have reduced the state of charge (start ${draft.startSocPercent}%, end ${draft.endSocPercent}%).`,
      details: { startSocPercent: draft.startSocPercent, endSocPercent: draft.endSocPercent },
    });
  }

  if (draft.batteryEnergyBasis === "from_battery_level") {
    // The energy was worked out from the battery levels and the rated capacity, so it carries the rounding of the
    // displayed percentage and any gap between rated and real capacity. Only a clear mismatch with the charger is flagged.
    if (draft.chargerEnergyWh > 0 && draft.batteryEnergyWh > draft.chargerEnergyWh * DERIVED_ABOVE_CHARGER) {
      warnings.push({
        code: "battery_level_change_exceeds_charger",
        message:
          `The battery level change (${draft.startSocPercent}% to ${draft.endSocPercent}%) is about ${Math.round(draft.batteryEnergyWh / 100) / 10} kWh of the battery, ` +
          `clearly more than the charger delivered (${draft.chargerEnergyWh / 1000} kWh). Check the levels, the energy figure and the battery's rated capacity.`,
        details: { chargerEnergyWh: draft.chargerEnergyWh, batteryEnergyWh: draft.batteryEnergyWh },
      });
    } else if (draft.chargerEnergyWh > 0 && draft.batteryEnergyWh < draft.chargerEnergyWh * DERIVED_BELOW_CHARGER) {
      warnings.push({
        code: "charging_loss_implausible",
        message:
          `The charger delivered ${draft.chargerEnergyWh / 1000} kWh but the battery level change (${draft.startSocPercent}% to ${draft.endSocPercent}%) ` +
          `is only about ${Math.round(draft.batteryEnergyWh / 100) / 10} kWh, which would mean losing over 40% in charging. Check the levels and the energy figure.`,
        details: { chargerEnergyWh: draft.chargerEnergyWh, batteryEnergyWh: draft.batteryEnergyWh },
      });
    }
    return warnings;
  }

  const allowed = draft.chargerEnergyWh * (1 + settings.batteryAboveChargerTolerancePercent / 100);
  if (draft.batteryEnergyWh > allowed) {
    warnings.push({
      code: "battery_energy_above_charger",
      message:
        `Battery-side energy (${draft.batteryEnergyWh / 1000} kWh) is higher than charger-side energy ` +
        `(${draft.chargerEnergyWh / 1000} kWh); the battery cannot receive more than the charger delivered.`,
      details: { chargerEnergyWh: draft.chargerEnergyWh, batteryEnergyWh: draft.batteryEnergyWh },
    });
  }

  return warnings;
}

/** Whether `candidate` looks like the same charge as `existing`. */
export function isLikelyDuplicate(
  candidate: Pick<StoredChargingSession, "startedAt" | "chargerEnergyWh">,
  existing: Pick<StoredChargingSession, "startedAt" | "chargerEnergyWh">,
  settings: Pick<Settings, "duplicateSessionStartToleranceMinutes" | "duplicateSessionEnergyTolerancePercent">,
): boolean {
  const minutesApart = Math.abs(Date.parse(candidate.startedAt) - Date.parse(existing.startedAt)) / MS_PER_MINUTE;
  if (minutesApart > settings.duplicateSessionStartToleranceMinutes) return false;
  const energyApart = Math.abs(candidate.chargerEnergyWh - existing.chargerEnergyWh);
  return energyApart <= existing.chargerEnergyWh * (settings.duplicateSessionEnergyTolerancePercent / 100);
}

function toStored(
  draft: Draft,
  sourceId: string | null,
  base: { id: string; vehicleId: string; createdAt: string },
  now: string,
  confirmed: boolean,
): StoredChargingSession {
  return {
    id: base.id,
    vehicleId: base.vehicleId,
    startedAt: draft.startedAt,
    durationMinutes: draft.durationMinutes,
    chargerEnergyWh: draft.chargerEnergyWh,
    batteryEnergyWh: draft.batteryEnergyWh,
    batteryEnergyBasis: draft.batteryEnergyBasis,
    category: draft.category,
    chargingType: draft.chargingType,
    sourceId,
    costMinor: draft.costMinor,
    currency: draft.currency,
    peakPowerW: draft.peakPowerW,
    startSocPercent: draft.startSocPercent,
    endSocPercent: draft.endSocPercent,
    temperatureC: draft.temperatureC,
    confirmedDespiteWarning: confirmed,
    createdAt: base.createdAt,
    updatedAt: now,
  };
}

export function createChargingService(deps: ChargingServiceDeps) {
  async function requireVehicle(repos: Repositories, id: string): Promise<Vehicle> {
    const vehicle = await repos.vehicles.findById(id);
    if (!vehicle) throw new NotFoundError("Vehicle", id);
    return vehicle;
  }

  async function resolveSource(repos: Repositories, name: string): Promise<SourceChoice> {
    const existing = await repos.chargingSources.findByNameKey(sourceNameKey(name));
    return existing ? { kind: "existing", source: existing } : { kind: "new", name: name.trim() };
  }

  /** Applies a source's category and type where the caller gave none, and reports what is still missing. */
  function applyDefaults(
    category: ChargingCategory | undefined,
    chargingType: ChargingType | undefined,
    source: SourceChoice,
  ): { category?: ChargingCategory; chargingType?: ChargingType; issues: FieldIssue[] } {
    const fromSource = source.kind === "existing" ? source.source : null;
    const resolvedCategory = category ?? fromSource?.category;
    const resolvedType = chargingType ?? fromSource?.defaultType ?? undefined;
    const issues: FieldIssue[] = [];
    if (resolvedCategory === undefined) issues.push({ field: "category", message: "category is required" });
    if (resolvedType === undefined) issues.push({ field: "chargingType", message: "charging type is required" });
    return { category: resolvedCategory, chargingType: resolvedType, issues };
  }

  /** All warnings for a draft: the session's own, a possible duplicate, and the odometer reading's. */
  async function collectWarnings(
    repos: Repositories,
    settings: Settings,
    vehicle: Vehicle,
    draft: Draft,
    existingId: string | null,
  ): Promise<Warning[]> {
    const warnings = checkSession(draft, settings);

    const toleranceMs = settings.duplicateSessionStartToleranceMinutes * MS_PER_MINUTE;
    const started = Date.parse(draft.startedAt);
    const nearby = await repos.chargingSessions.startedBetween(
      vehicle.id,
      new Date(started - toleranceMs).toISOString(),
      new Date(started + toleranceMs).toISOString(),
      existingId ?? undefined,
    );
    const duplicate = nearby.find((other) => isLikelyDuplicate(draft, other, settings));
    if (duplicate) {
      warnings.push({
        code: "possible_duplicate_session",
        message: `This looks like the session already recorded at ${duplicate.startedAt} (${duplicate.chargerEnergyWh / 1000} kWh).`,
        details: { existingSessionId: duplicate.id, existingStartedAt: duplicate.startedAt },
      });
    }

    const ctx: OdometerContext = { repos, settings, newId: deps.newId, now: deps.now };
    const existingReading = existingId ? await repos.odometer.findByOrigin("charging_session", existingId) : null;
    warnings.push(
      ...(await checkReadingCandidate(ctx, vehicle, { recordedAt: draft.startedAt, value: draft.odometer }, existingReading)),
    );
    return warnings;
  }

  /** Writes the session, its source if new, and the odometer reading it owns. */
  async function persist(
    repos: Repositories,
    settings: Settings,
    vehicle: Vehicle,
    draft: Draft,
    warnings: Warning[],
    existing: ChargingSession | null,
  ): Promise<ChargingSession> {
    const now = deps.now();

    let sourceId: string | null = null;
    if (draft.source.kind === "existing") sourceId = draft.source.source.id;
    if (draft.source.kind === "new") {
      // A source named while recording is created from the session's own category and type.
      const source: ChargingSource = {
        id: deps.newId(),
        name: draft.source.name,
        nameKey: sourceNameKey(draft.source.name),
        category: draft.category,
        defaultType: draft.chargingType,
        createdAt: now,
        updatedAt: now,
      };
      await repos.chargingSources.insert(source);
      sourceId = source.id;
    }

    const base = {
      id: existing?.id ?? deps.newId(),
      vehicleId: vehicle.id,
      createdAt: existing?.createdAt ?? now,
    };
    const stored = toStored(draft, sourceId, base, now, warnings.length > 0);
    if (existing) await repos.chargingSessions.update(stored);
    else await repos.chargingSessions.insert(stored);

    const ctx: OdometerContext = { repos, settings, newId: deps.newId, now: deps.now };
    const existingReading = existing ? await repos.odometer.findByOrigin("charging_session", existing.id) : null;
    await persistReading(
      ctx,
      vehicle,
      {
        recordedAt: draft.startedAt,
        value: draft.odometer,
        socPercent: null,
        origin: "charging_session",
        originId: base.id,
      },
      // The reading is marked confirmed only for its own (odometer) warnings.
      warnings.filter((w) => w.code.startsWith("odometer_")),
      existingReading,
    );

    const saved = await repos.chargingSessions.findById(base.id);
    if (!saved) throw new Error(`Charging session ${base.id} was not found after saving.`);
    return saved;
  }

  const sources = {
    async list(): Promise<ChargingSource[]> {
      return deps.uow.run((repos) => repos.chargingSources.list());
    },

    /** Existing sources whose names match what the owner has typed so far, best matches first. */
    async suggest(query: string): Promise<ChargingSource[]> {
      const key = sourceNameKey(query);
      const all = await deps.uow.run((repos) => repos.chargingSources.list());
      if (key === "") return all;
      const matches = all.filter((s) => s.nameKey.includes(key));
      return [...matches.filter((s) => s.nameKey.startsWith(key)), ...matches.filter((s) => !s.nameKey.startsWith(key))];
    },

    /** Renames a source; every session linked to it shows the new name. */
    async rename(id: string, newName: string): Promise<ChargingSource> {
      const parsed = sourceNameSchema.safeParse(newName);
      if (!parsed.success) throw validationErrorFrom(parsed.error);
      return deps.uow.run(async (repos) => {
        const source = await repos.chargingSources.findById(id);
        if (!source) throw new NotFoundError("Charging source", id);

        const key = sourceNameKey(parsed.data);
        const clash = await repos.chargingSources.findByNameKey(key);
        if (clash && clash.id !== id) throw new ConflictError(`A charging source named "${clash.name}" already exists.`);

        const renamed: ChargingSource = { ...source, name: parsed.data, nameKey: key, updatedAt: deps.now() };
        await repos.chargingSources.update(renamed);
        return renamed;
      });
    },
  };

  return {
    sources,

    /**
     * Records a charging session and the odometer reading it owns, in one transaction.
     * Warnings from the session and from its odometer reading come back together; nothing is
     * stored until the call is repeated with confirm.
     */
    async record(
      vehicleId: string,
      input: ChargingSessionInput,
      options: WriteOptions = {},
    ): Promise<WriteResult<ChargingSession>> {
      const parsed = chargingSessionInputSchema.safeParse(input);
      const input_ = parsed.success ? parsed.data : null;
      const issues: FieldIssue[] = parsed.success ? [] : validationErrorFrom(parsed.error).issues;

      // Category and type may come from the source, so a missing one is only an error once the
      // source has been looked at. Report it together with any other problems.
      const settings = await deps.getSettings();
      return deps.uow.run(async (repos): Promise<WriteResult<ChargingSession>> => {
        const vehicle = await requireVehicle(repos, vehicleId);

        const rawSourceName = (input as { sourceName?: unknown }).sourceName;
        const source: SourceChoice =
          typeof rawSourceName === "string" && rawSourceName.trim() !== ""
            ? await resolveSource(repos, rawSourceName)
            : { kind: "none" };
        const defaults = applyDefaults(
          (input as { category?: ChargingCategory }).category,
          (input as { chargingType?: ChargingType }).chargingType,
          source,
        );
        // A category or type that failed its own validation is already reported; do not repeat it as missing.
        const alreadyReported = new Set(issues.map((i) => i.field));
        issues.push(...defaults.issues.filter((i) => !alreadyReported.has(i.field)));
        if (issues.length > 0 || input_ === null || defaults.category === undefined || defaults.chargingType === undefined) {
          throw new ValidationError(issues);
        }

        let batteryEnergyWh: number;
        let batteryEnergyBasis: BatteryEnergyBasis = "measured";
        if (input_.batteryEnergyKwh !== undefined) {
          batteryEnergyWh = kwhToWh(input_.batteryEnergyKwh);
        } else {
          const derived = deriveBatteryEnergy(vehicle, input_.startSocPercent ?? null, input_.endSocPercent ?? null);
          if ("issues" in derived) throw new ValidationError(derived.issues);
          batteryEnergyWh = derived.wh;
          batteryEnergyBasis = "from_battery_level";
        }

        const draft: Draft = {
          startedAt: normalizeTimestamp(input_.startedAt),
          durationMinutes: input_.durationMinutes,
          chargerEnergyWh: kwhToWh(input_.chargerEnergyKwh),
          batteryEnergyWh,
          batteryEnergyBasis,
          odometer: input_.odometer,
          category: defaults.category,
          chargingType: defaults.chargingType,
          source,
          costMinor: input_.cost ? amountToMinor(input_.cost.amount) : null,
          currency: input_.cost ? input_.cost.currency : null,
          peakPowerW: input_.peakPowerKw === undefined ? null : kwToW(input_.peakPowerKw),
          startSocPercent: input_.startSocPercent ?? null,
          endSocPercent: input_.endSocPercent ?? null,
          temperatureC: input_.temperatureC ?? null,
        };

        const warnings = await collectWarnings(repos, settings, vehicle, draft, null);
        if (warnings.length > 0 && !options.confirm) return { status: "needs_confirmation", warnings };

        const session = await persist(repos, settings, vehicle, draft, warnings, null);
        return { status: "stored", value: session, confirmedWarnings: warnings };
      });
    },

    /** Corrects a session. Every validation runs again, and the linked odometer reading follows. */
    async update(
      sessionId: string,
      patch: ChargingSessionPatch,
      options: WriteOptions = {},
    ): Promise<WriteResult<ChargingSession>> {
      const parsed = chargingSessionPatchSchema.safeParse(patch);
      if (!parsed.success) throw validationErrorFrom(parsed.error);
      const changes = parsed.data;

      const settings = await deps.getSettings();
      return deps.uow.run(async (repos): Promise<WriteResult<ChargingSession>> => {
        const existing = await repos.chargingSessions.findById(sessionId);
        if (!existing) throw new NotFoundError("Charging session", sessionId);
        const vehicle = await requireVehicle(repos, existing.vehicleId);

        let source: SourceChoice;
        if (changes.sourceName === undefined) {
          const current = existing.sourceId ? await repos.chargingSources.findById(existing.sourceId) : null;
          source = current ? { kind: "existing", source: current } : { kind: "none" };
        } else if (changes.sourceName === null) {
          source = { kind: "none" };
        } else {
          source = await resolveSource(repos, changes.sourceName);
        }

        const startSoc = changes.startSocPercent === undefined ? existing.startSocPercent : changes.startSocPercent;
        const endSoc = changes.endSocPercent === undefined ? existing.endSocPercent : changes.endSocPercent;
        let batteryEnergyWh = existing.batteryEnergyWh;
        let batteryEnergyBasis = existing.batteryEnergyBasis;
        if (typeof changes.batteryEnergyKwh === "number") {
          batteryEnergyWh = kwhToWh(changes.batteryEnergyKwh);
          batteryEnergyBasis = "measured";
        } else if (
          changes.batteryEnergyKwh === null ||
          (existing.batteryEnergyBasis === "from_battery_level" && (changes.startSocPercent !== undefined || changes.endSocPercent !== undefined))
        ) {
          // Worked out again from the battery levels.
          const derived = deriveBatteryEnergy(vehicle, startSoc, endSoc);
          if ("issues" in derived) throw new ValidationError(derived.issues);
          batteryEnergyWh = derived.wh;
          batteryEnergyBasis = "from_battery_level";
        }

        const draft: Draft = {
          startedAt: changes.startedAt ? normalizeTimestamp(changes.startedAt) : existing.startedAt,
          durationMinutes: changes.durationMinutes ?? existing.durationMinutes,
          chargerEnergyWh:
            changes.chargerEnergyKwh === undefined ? existing.chargerEnergyWh : kwhToWh(changes.chargerEnergyKwh),
          batteryEnergyWh,
          batteryEnergyBasis,
          odometer: changes.odometer ?? existing.odometer,
          category: changes.category ?? existing.category,
          chargingType: changes.chargingType ?? existing.chargingType,
          source,
          costMinor:
            changes.cost === undefined ? existing.costMinor : changes.cost === null ? null : amountToMinor(changes.cost.amount),
          currency: changes.cost === undefined ? existing.currency : changes.cost === null ? null : changes.cost.currency,
          peakPowerW:
            changes.peakPowerKw === undefined ? existing.peakPowerW : changes.peakPowerKw === null ? null : kwToW(changes.peakPowerKw),
          startSocPercent: startSoc,
          endSocPercent: endSoc,
          temperatureC: changes.temperatureC === undefined ? existing.temperatureC : changes.temperatureC,
        };

        const warnings = await collectWarnings(repos, settings, vehicle, draft, existing.id);
        if (warnings.length > 0 && !options.confirm) return { status: "needs_confirmation", warnings };

        const session = await persist(repos, settings, vehicle, draft, warnings, existing);
        return { status: "stored", value: session, confirmedWarnings: warnings };
      });
    },

    /** Deletes a session and the odometer reading it owns. */
    async delete(sessionId: string): Promise<void> {
      await deps.uow.run(async (repos) => {
        const existing = await repos.chargingSessions.findById(sessionId);
        if (!existing) throw new NotFoundError("Charging session", sessionId);
        const reading = await repos.odometer.findByOrigin("charging_session", sessionId);
        // The session goes first so nothing is ever left pointing at a missing reading.
        await repos.chargingSessions.delete(sessionId);
        if (reading) await repos.odometer.delete(reading.id);
      });
    },

    async get(sessionId: string): Promise<ChargingSession> {
      return deps.uow.run(async (repos) => {
        const session = await repos.chargingSessions.findById(sessionId);
        if (!session) throw new NotFoundError("Charging session", sessionId);
        return session;
      });
    },

    /** Sessions for one vehicle, newest first, optionally filtered. */
    async list(vehicleId: string, query: ChargingSessionQuery = {}): Promise<ChargingSession[]> {
      return deps.uow.run(async (repos) => {
        await requireVehicle(repos, vehicleId);
        const filters: ChargingSessionFilters = {};
        if (query.from !== undefined) filters.from = normalizeTimestamp(query.from);
        if (query.to !== undefined) filters.to = normalizeTimestamp(query.to);
        if (query.category !== undefined) filters.category = query.category;
        if (query.chargingType !== undefined) filters.chargingType = query.chargingType;
        if (query.sourceName !== undefined) {
          const source = await repos.chargingSources.findByNameKey(sourceNameKey(query.sourceName));
          if (!source) return [];
          filters.sourceId = source.id;
        }
        return repos.chargingSessions.list(vehicleId, filters);
      });
    },
  };
}

export type ChargingService = ReturnType<typeof createChargingService>;
