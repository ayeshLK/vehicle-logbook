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
import { ConflictError, NotFoundError, ValidationError, validationErrorFrom } from "./errors.js";
import { normalizeTimestamp, readingInputSchema, upsertOriginReading, type OdometerContext } from "./odometer.js";
import type { Repositories, UnitOfWork, Vehicle } from "./ports.js";
import type { Warning, WriteOptions, WriteResult } from "./result.js";
import type { Settings } from "./settings.js";
import { DISTANCE_UNITS } from "./units.js";

const required = (what: string) =>
  z.string({ error: `${what} is required` }).trim().min(1, `${what} is required`);

const vinSchema = z.string().trim().min(1, "VIN cannot be empty").max(32, "VIN is too long");
const capacityKwhSchema = z
  .number({ error: "rated capacity must be a number of kWh" })
  .positive("rated capacity must be greater than zero")
  .max(1000, "rated capacity is implausibly large");
const yearSchema = z
  .number({ error: "year is required" })
  .int("year must be a whole number")
  .min(1900, "year is out of range")
  .max(2100, "year is out of range");
const unitSchema = z.enum(DISTANCE_UNITS, { error: "distance unit must be km or mi" });

export const registerVehicleSchema = z.object({
  name: required("name"),
  make: required("make"),
  model: required("model"),
  year: yearSchema,
  powertrain: z
    .string({ error: "powertrain is required" })
    .refine((v) => v === "EV", { message: "only EV is supported" }),
  distanceUnit: unitSchema.default("km"),
  vin: vinSchema.optional(),
  ratedCapacityKwh: capacityKwhSchema.optional(),
});

export const updateVehicleSchema = z.strictObject({
  name: required("name").optional(),
  make: required("make").optional(),
  model: required("model").optional(),
  year: yearSchema.optional(),
  distanceUnit: unitSchema.optional(),
  vin: vinSchema.nullable().optional(),
  ratedCapacityKwh: capacityKwhSchema.nullable().optional(),
});

const closeSchema = z.object({
  status: z.enum(["sold", "retired"], { error: "status must be sold or retired" }),
  date: z.iso.date({ error: "date must be YYYY-MM-DD" }),
  finalReading: readingInputSchema.partial({ recordedAt: true }).optional(),
});

export type RegisterVehicleInput = z.input<typeof registerVehicleSchema>;
export type UpdateVehicleInput = z.input<typeof updateVehicleSchema>;
export type CloseVehicleInput = z.input<typeof closeSchema>;

export interface VehicleServiceDeps {
  uow: UnitOfWork;
  getSettings: () => Promise<Settings>;
  newId: () => string;
  now: () => string;
}

function kwhToWh(kwh: number): number {
  return Math.round(kwh * 1000);
}

async function requireVehicle(repos: Repositories, id: string): Promise<Vehicle> {
  const vehicle = await repos.vehicles.findById(id);
  if (!vehicle) throw new NotFoundError("Vehicle", id);
  return vehicle;
}

/** Active vehicles first by name, then sold or retired ones, most recently closed first. */
export function sortVehicles(vehicles: Vehicle[]): Vehicle[] {
  return [...vehicles].sort((a, b) => {
    const aActive = a.status === "active";
    const bActive = b.status === "active";
    if (aActive !== bActive) return aActive ? -1 : 1;
    if (aActive) return a.name.localeCompare(b.name);
    return (b.statusDate ?? "").localeCompare(a.statusDate ?? "");
  });
}

export function createVehicleService(deps: VehicleServiceDeps) {
  return {
    async register(input: RegisterVehicleInput): Promise<Vehicle> {
      const parsed = registerVehicleSchema.safeParse(input);
      if (!parsed.success) throw validationErrorFrom(parsed.error);
      const data = parsed.data;

      const now = deps.now();
      const vehicle: Vehicle = {
        id: deps.newId(),
        name: data.name,
        make: data.make,
        model: data.model,
        year: data.year,
        powertrain: "EV",
        distanceUnit: data.distanceUnit,
        vin: data.vin ?? null,
        ratedCapacityWh: data.ratedCapacityKwh === undefined ? null : kwhToWh(data.ratedCapacityKwh),
        status: "active",
        statusDate: null,
        createdAt: now,
        updatedAt: now,
      };
      await deps.uow.run((repos) => repos.vehicles.insert(vehicle));
      return vehicle;
    },

    async get(id: string): Promise<Vehicle> {
      return deps.uow.run((repos) => requireVehicle(repos, id));
    },

    /** Active vehicles first, then sold or retired ones. */
    async list(): Promise<Vehicle[]> {
      return sortVehicles(await deps.uow.run((repos) => repos.vehicles.list()));
    },

    /** Corrects vehicle details. The distance unit can only change while the vehicle has no distance data. */
    async update(id: string, patch: UpdateVehicleInput): Promise<Vehicle> {
      const parsed = updateVehicleSchema.safeParse(patch);
      if (!parsed.success) throw validationErrorFrom(parsed.error);
      const changes = parsed.data;

      return deps.uow.run(async (repos) => {
        const vehicle = await requireVehicle(repos, id);

        if (changes.distanceUnit !== undefined && changes.distanceUnit !== vehicle.distanceUnit) {
          if ((await repos.odometer.count(id)) > 0) {
            throw new ConflictError(
              `The distance unit is fixed once a vehicle has distance data. "${vehicle.name}" already has readings in ${vehicle.distanceUnit}.`,
            );
          }
        }

        const updated: Vehicle = {
          ...vehicle,
          name: changes.name ?? vehicle.name,
          make: changes.make ?? vehicle.make,
          model: changes.model ?? vehicle.model,
          year: changes.year ?? vehicle.year,
          distanceUnit: changes.distanceUnit ?? vehicle.distanceUnit,
          vin: changes.vin === undefined ? vehicle.vin : changes.vin,
          ratedCapacityWh:
            changes.ratedCapacityKwh === undefined
              ? vehicle.ratedCapacityWh
              : changes.ratedCapacityKwh === null
                ? null
                : kwhToWh(changes.ratedCapacityKwh),
          updatedAt: deps.now(),
        };
        await repos.vehicles.update(updated);
        return updated;
      });
    },

    /**
     * Marks a vehicle sold or retired on a date, optionally recording a final odometer reading.
     * History stays readable and exportable. The final reading goes through the same checks as
     * any reading; if it needs confirmation, nothing changes until the call is repeated with confirm.
     */
    async close(id: string, input: CloseVehicleInput, options: WriteOptions = {}): Promise<WriteResult<Vehicle>> {
      const parsed = closeSchema.safeParse(input);
      if (!parsed.success) throw validationErrorFrom(parsed.error);
      const { status, date, finalReading } = parsed.data;

      // A final reading defaults to the end of the closing day.
      const recordedAt = finalReading
        ? finalReading.recordedAt === undefined
          ? `${date}T23:59:59.999Z`
          : normalizeTimestamp(finalReading.recordedAt)
        : null;
      if (recordedAt !== null && recordedAt.slice(0, 10) > date) {
        throw new ValidationError([
          { field: "finalReading.recordedAt", message: "the final reading cannot be dated after the closing date" },
        ]);
      }

      const settings = await deps.getSettings();
      return deps.uow.run(async (repos): Promise<WriteResult<Vehicle>> => {
        const vehicle = await requireVehicle(repos, id);

        let confirmedWarnings: Warning[] = [];
        if (finalReading && recordedAt !== null) {
          const ctx: OdometerContext = { repos, settings, newId: deps.newId, now: deps.now };
          const result = await upsertOriginReading(
            ctx,
            vehicle,
            "vehicle_status",
            vehicle.id,
            { recordedAt, value: finalReading.value, socPercent: finalReading.socPercent ?? null },
            options,
          );
          if (result.status === "needs_confirmation") return result;
          confirmedWarnings = result.confirmedWarnings;
        }

        const closed: Vehicle = { ...vehicle, status, statusDate: date, updatedAt: deps.now() };
        await repos.vehicles.update(closed);
        return { status: "stored", value: closed, confirmedWarnings };
      });
    },

    /** Returns a sold or retired vehicle to active so it takes new records again. */
    async reactivate(id: string): Promise<Vehicle> {
      return deps.uow.run(async (repos) => {
        const vehicle = await requireVehicle(repos, id);
        const active: Vehicle = { ...vehicle, status: "active", statusDate: null, updatedAt: deps.now() };
        await repos.vehicles.update(active);
        return active;
      });
    },
  };
}

export type VehicleService = ReturnType<typeof createVehicleService>;
