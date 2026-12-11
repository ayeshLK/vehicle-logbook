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
import { latestBatteryLevel, type BatteryLevel } from "./battery-level.js";
import { NotFoundError, OriginOwnedError, validationErrorFrom } from "./errors.js";
import { checkReading } from "./odometer-checks.js";
import type { OdometerReading, ReadingOrigin, Repositories, UnitOfWork, Vehicle } from "./ports.js";
import type { Warning, WriteOptions, WriteResult } from "./result.js";
import type { Settings } from "./settings.js";
import { assertAcceptsRecordDated } from "./vehicle-rules.js";

const readingFields = {
  recordedAt: z
    .string({ error: "recordedAt is required" })
    .refine((v) => z.iso.datetime({ offset: true }).safeParse(v).success, {
      message: "recordedAt must be an ISO 8601 date-time",
    }),
  value: z
    .number({ error: "odometer value is required" })
    .int("odometer value must be a whole number")
    .min(0, "odometer value cannot be negative"),
  socPercent: z
    .number({ error: "state of charge must be a number" })
    .int("state of charge must be a whole percent")
    .min(0, "state of charge must be between 0 and 100")
    .max(100, "state of charge must be between 0 and 100"),
};

export const readingInputSchema = z.object({
  recordedAt: readingFields.recordedAt,
  value: readingFields.value,
  socPercent: readingFields.socPercent.optional(),
});

export const readingPatchSchema = z.strictObject({
  recordedAt: readingFields.recordedAt.optional(),
  value: readingFields.value.optional(),
  socPercent: readingFields.socPercent.nullable().optional(),
});

export type ReadingInput = z.input<typeof readingInputSchema>;
export type ReadingPatch = z.input<typeof readingPatchSchema>;

export interface ReadingCandidate {
  recordedAt: string;
  value: number;
  socPercent: number | null;
  origin: ReadingOrigin;
  originId: string | null;
}

/** What the pure functions need. `settings` is read before the transaction starts. */
export interface OdometerContext {
  repos: Repositories;
  settings: Settings;
  newId: () => string;
  now: () => string;
}

export function normalizeTimestamp(iso: string): string {
  return new Date(iso).toISOString();
}

export type ParsedReading = Pick<ReadingCandidate, "recordedAt" | "value" | "socPercent">;

export function parseReadingInput(input: unknown): ParsedReading {
  const parsed = readingInputSchema.safeParse(input);
  if (!parsed.success) throw validationErrorFrom(parsed.error);
  return {
    recordedAt: normalizeTimestamp(parsed.data.recordedAt),
    value: parsed.data.value,
    socPercent: parsed.data.socPercent ?? null,
  };
}

/**
 * The warnings a reading would raise, without storing anything. Records that own a reading and
 * have warnings of their own (a charging session) use this to ask for one combined confirmation.
 * Throws if the vehicle is sold or retired and the reading is dated after its closing date.
 */
export async function checkReadingCandidate(
  ctx: OdometerContext,
  vehicle: Vehicle,
  candidate: Pick<ReadingCandidate, "recordedAt" | "value">,
  existing: OdometerReading | null = null,
): Promise<Warning[]> {
  assertAcceptsRecordDated(vehicle, candidate.recordedAt);
  const { before, after } = await ctx.repos.odometer.neighbours(vehicle.id, candidate.recordedAt, existing?.id);
  return checkReading({
    recordedAt: candidate.recordedAt,
    value: candidate.value,
    before,
    after,
    ceilingPerDay: ctx.settings.odometerJumpCeilingPerDay,
  });
}

/** Writes a reading that has already been checked. `warnings` are the ones the caller confirmed. */
export async function persistReading(
  ctx: OdometerContext,
  vehicle: Vehicle,
  candidate: ReadingCandidate,
  warnings: Warning[],
  existing: OdometerReading | null = null,
): Promise<OdometerReading> {
  const now = ctx.now();
  const reading: OdometerReading = {
    id: existing?.id ?? ctx.newId(),
    vehicleId: vehicle.id,
    recordedAt: candidate.recordedAt,
    value: candidate.value,
    socPercent: candidate.socPercent,
    origin: candidate.origin,
    originId: candidate.originId,
    confirmedDespiteWarning: warnings.length > 0,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };
  if (existing) await ctx.repos.odometer.update(reading);
  else await ctx.repos.odometer.insert(reading);
  return reading;
}

/**
 * Checks and stores one reading. Used for manual readings and, inside the caller's own
 * transaction, for readings that services and vehicle status changes own.
 * `existing` is the reading being replaced, when there is one.
 */
export async function storeReading(
  ctx: OdometerContext,
  vehicle: Vehicle,
  candidate: ReadingCandidate,
  options: WriteOptions,
  existing: OdometerReading | null = null,
): Promise<WriteResult<OdometerReading>> {
  const warnings = await checkReadingCandidate(ctx, vehicle, candidate, existing);
  if (warnings.length > 0 && !options.confirm) return { status: "needs_confirmation", warnings };
  const reading = await persistReading(ctx, vehicle, candidate, warnings, existing);
  return { status: "stored", value: reading, confirmedWarnings: warnings };
}

/**
 * Creates or updates the reading owned by another record (a charging session, a service, a
 * sale). Calling it again for the same origin updates the one reading, never adds a second.
 */
export async function upsertOriginReading(
  ctx: OdometerContext,
  vehicle: Vehicle,
  origin: Exclude<ReadingOrigin, "manual">,
  originId: string,
  candidate: Pick<ReadingCandidate, "recordedAt" | "value" | "socPercent">,
  options: WriteOptions,
): Promise<WriteResult<OdometerReading>> {
  const existing = await ctx.repos.odometer.findByOrigin(origin, originId);
  return storeReading(ctx, vehicle, { ...candidate, origin, originId }, options, existing);
}

/** Removes the reading owned by another record, for example when that record is deleted. */
export async function removeOriginReading(
  repos: Repositories,
  origin: Exclude<ReadingOrigin, "manual">,
  originId: string,
): Promise<void> {
  const existing = await repos.odometer.findByOrigin(origin, originId);
  if (existing) await repos.odometer.delete(existing.id);
}

export interface OdometerServiceDeps {
  uow: UnitOfWork;
  getSettings: () => Promise<Settings>;
  newId: () => string;
  now: () => string;
}

function originOwned(reading: OdometerReading): OriginOwnedError {
  const where =
    reading.origin === "charging_session"
      ? "the charging session"
      : reading.origin === "service"
        ? "the service record"
        : "the vehicle's sold or retired status";
  return new OriginOwnedError(reading.origin, `This reading belongs to ${where}. Edit it there instead.`);
}

export function createOdometerService(deps: OdometerServiceDeps) {
  // Settings are read before the transaction opens: with a single SQLite connection, a query
  // made on the root handle while a transaction is open would wait for that transaction.
  async function context(repos: Repositories, settings: Settings): Promise<OdometerContext> {
    return { repos, settings, newId: deps.newId, now: deps.now };
  }

  async function requireVehicle(repos: Repositories, vehicleId: string): Promise<Vehicle> {
    const vehicle = await repos.vehicles.findById(vehicleId);
    if (!vehicle) throw new NotFoundError("Vehicle", vehicleId);
    return vehicle;
  }

  return {
    /** Records a manual reading (a weekly check, a glance at the dash). */
    async record(vehicleId: string, input: ReadingInput, options: WriteOptions = {}) {
      const candidate = parseReadingInput(input);
      const settings = await deps.getSettings();
      return deps.uow.run(async (repos) => {
        const vehicle = await requireVehicle(repos, vehicleId);
        return storeReading(
          await context(repos, settings),
          vehicle,
          { ...candidate, origin: "manual", originId: null },
          options,
        );
      });
    },

    /** Corrects a manual reading. Readings owned by another record are changed through that record. */
    async correct(readingId: string, patch: ReadingPatch, options: WriteOptions = {}) {
      const parsed = readingPatchSchema.safeParse(patch);
      if (!parsed.success) throw validationErrorFrom(parsed.error);
      const settings = await deps.getSettings();
      return deps.uow.run(async (repos) => {
        const existing = await repos.odometer.findById(readingId);
        if (!existing) throw new NotFoundError("Odometer reading", readingId);
        if (existing.origin !== "manual") throw originOwned(existing);

        const vehicle = await requireVehicle(repos, existing.vehicleId);
        const next = parsed.data;
        return storeReading(
          await context(repos, settings),
          vehicle,
          {
            recordedAt: next.recordedAt ? normalizeTimestamp(next.recordedAt) : existing.recordedAt,
            value: next.value ?? existing.value,
            socPercent: next.socPercent === undefined ? existing.socPercent : next.socPercent,
            origin: "manual",
            originId: null,
          },
          options,
          existing,
        );
      });
    },

    /** Removes a manual reading. */
    async remove(readingId: string): Promise<void> {
      await deps.uow.run(async (repos) => {
        const existing = await repos.odometer.findById(readingId);
        if (!existing) throw new NotFoundError("Odometer reading", readingId);
        if (existing.origin !== "manual") throw originOwned(existing);
        await repos.odometer.delete(readingId);
      });
    },

    async get(readingId: string): Promise<OdometerReading> {
      return deps.uow.run(async (repos) => {
        const reading = await repos.odometer.findById(readingId);
        if (!reading) throw new NotFoundError("Odometer reading", readingId);
        return reading;
      });
    },

    /** The vehicle's whole odometer history, oldest first. */
    async history(vehicleId: string): Promise<OdometerReading[]> {
      return deps.uow.run(async (repos) => {
        await requireVehicle(repos, vehicleId);
        return repos.odometer.listByVehicle(vehicleId);
      });
    },

    /** The newest battery level the vehicle is known to have: from a reading, or from the end of a charge. */
    async latestBatteryLevel(vehicleId: string): Promise<BatteryLevel | null> {
      return deps.uow.run(async (repos) => {
        await requireVehicle(repos, vehicleId);
        return latestBatteryLevel(await repos.odometer.listByVehicle(vehicleId), await repos.chargingSessions.list(vehicleId));
      });
    },

    async latest(vehicleId: string): Promise<OdometerReading | null> {
      return deps.uow.run((repos) => repos.odometer.latest(vehicleId));
    },
  };
}

export type OdometerService = ReturnType<typeof createOdometerService>;
