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

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { App } from "../../app.js";
import {
  ACCESS_LEVEL_LABEL,
  ConflictError,
  IntegrityError,
  NotFoundError,
  ValidationError,
  levelAllows,
  type AccessLevel,
  type Vehicle,
  type WriteResult,
} from "../../core/index.js";

export interface ToolContext {
  app: App;
  level: AccessLevel;
}

export type ToolResult = { content: Array<{ type: "text"; text: string }>; isError?: boolean };

export const text = (value: unknown): string => JSON.stringify(value, null, 2);
export const ok = (value: unknown): ToolResult => ({ content: [{ type: "text", text: text(value) }] });
export const fail = (message: string, extra: Record<string, unknown> = {}): ToolResult => ({
  content: [{ type: "text", text: text({ error: message, ...extra }) }],
  isError: true,
});

/** Turns the application's errors into a result the agent can read and act on. */
export function describeError(error: unknown): ToolResult {
  if (error instanceof ValidationError) return fail("The values were not accepted.", { problems: error.issues });
  if (error instanceof NotFoundError || error instanceof ConflictError) return fail(error.message);
  if (error instanceof IntegrityError) return fail("The stored data failed an integrity check. Tell the owner.");
  console.error(error);
  return fail("Something went wrong on the server.");
}

/** Runs a tool, refusing it when the agent's level is below what the tool needs. */
export function guarded(ctx: ToolContext, needed: AccessLevel, run: () => Promise<ToolResult>): Promise<ToolResult> {
  if (!levelAllows(ctx.level, needed)) {
    return Promise.resolve(
      fail(`This needs "${ACCESS_LEVEL_LABEL[needed]}" access, and the agent is set to "${ACCESS_LEVEL_LABEL[ctx.level]}". Ask the owner to raise it on the Agent screen of the logbook.`, {
        currentLevel: ctx.level,
        requiredLevel: needed,
      }),
    );
  }
  return run().catch(describeError);
}

/** A vehicle by id or name; the only active vehicle when none is named. */
export async function resolveVehicle(app: App, reference: string | undefined): Promise<Vehicle> {
  const vehicles = await app.vehicles.list();
  if (reference) {
    const wanted = reference.trim().toLowerCase();
    const match = vehicles.find((v) => v.id === reference) ?? vehicles.find((v) => v.name.toLowerCase() === wanted);
    if (!match) throw new NotFoundError("Vehicle", `${reference} (known vehicles: ${vehicles.map((v) => v.name).join(", ") || "none"})`);
    return match;
  }
  const active = vehicles.filter((v) => v.status === "active");
  if (active.length === 1) return active[0]!;
  throw new ValidationError([
    { field: "vehicle", message: active.length === 0 ? "there is no active vehicle" : `name the vehicle: ${active.map((v) => v.name).join(", ")}` },
  ]);
}

export const vehicleArg = z.string().optional().describe("The vehicle's name or id. Optional when the owner has only one active vehicle.");
export const confirmArg = z.boolean().optional().describe("Set to true only to repeat a call that came back as needs_confirmation, after the owner accepted the warnings.");
export const inferredArg = z.boolean().optional().describe("Set to true when any value was inferred or guessed rather than stated by the owner. Nothing is stored; you get a preview to show them first.");
export const costArg = z.object({ amount: z.number().describe("In the major unit, e.g. 2100.50"), currency: z.string().describe("Three-letter code, e.g. LKR") }).optional();

/** The shared flow of every recording tool: preview when inferred, warnings need an explicit repeat, then audit. */
async function recordWrite<T>(
  ctx: ToolContext,
  spec: {
    tool: string;
    entityType: string;
    vehicleId: string;
    payload: unknown;
    inferred: boolean | undefined;
    confirm: boolean | undefined;
    store: () => Promise<WriteResult<T>>;
    idOf: (value: T) => string;
  },
): Promise<ToolResult> {
  if (spec.inferred && !spec.confirm) {
    return ok({
      status: "preview",
      stored: false,
      wouldStore: spec.payload,
      next: "Nothing has been stored. Show this to the owner. If it is right, repeat the same call with confirm: true (and without changing inferred).",
    });
  }
  const result = await spec.store();
  if (result.status === "needs_confirmation") {
    return ok({
      status: "needs_confirmation",
      stored: false,
      warnings: result.warnings,
      next: "Nothing has been stored. Show these warnings to the owner. Only if they accept, repeat the same call with confirm: true. If a value was wrong, fix it and call again.",
    });
  }
  await ctx.app.agent.audit.record({
    tool: spec.tool,
    action: "create",
    entityType: spec.entityType,
    entityId: spec.idOf(result.value),
    vehicleId: spec.vehicleId,
    previous: null,
    next: result.value,
  });
  return ok({ status: "stored", stored: true, record: result.value, confirmedWarnings: result.confirmedWarnings });
}

export const READ = { readOnlyHint: true, openWorldHint: false } as const;
export const WRITE = { readOnlyHint: false, destructiveHint: false, openWorldHint: false } as const;

export function registerTools(server: McpServer, ctx: ToolContext): void {
  const { app } = ctx;

  // ---- reading -------------------------------------------------------------------------------

  server.registerTool(
    "list_vehicles",
    { title: "List vehicles", description: "The owner's vehicles with their status. Use a vehicle's name in other tools.", inputSchema: {}, annotations: READ },
    () =>
      guarded(ctx, "read_only", async () =>
        ok((await app.vehicles.list()).map((v) => ({ id: v.id, name: v.name, make: v.make, model: v.model, year: v.year, distanceUnit: v.distanceUnit, status: v.status, vin: v.vin }))),
      ),
  );

  server.registerTool(
    "what_is_due",
    {
      title: "What is due",
      description: "Service items that are overdue, due soon or upcoming for a vehicle, each with its status, the value that decided it (distance or date), what remains, and a labelled estimate where one can be made.",
      inputSchema: { vehicle: vehicleArg },
      annotations: READ,
    },
    ({ vehicle }) =>
      guarded(ctx, "read_only", async () => {
        const v = await resolveVehicle(app, vehicle);
        const [due, latest] = await Promise.all([app.due.list(v.id), app.odometer.latest(v.id)]);
        return ok({ vehicle: v.name, distanceUnit: v.distanceUnit, latestOdometer: latest ? { value: latest.value, recordedAt: latest.recordedAt } : null, needsAttention: due.badge, items: due.items });
      }),
  );

  server.registerTool(
    "lookup_names",
    {
      title: "Look up existing names",
      description: "Find names the owner already uses, so you reuse their spelling instead of inventing a new one. Kinds: keys (service detail keys), metrics, charging_sources, work_types, providers (service stations).",
      inputSchema: {
        kind: z.enum(["keys", "metrics", "charging_sources", "work_types", "providers"]),
        query: z.string().optional().describe("Part of the name; omit to list the first matches."),
      },
      annotations: READ,
    },
    ({ kind, query }) =>
      guarded(ctx, "read_only", async () => {
        const q = query ?? "";
        const needle = q.trim().toLowerCase();
        const limit = 50;
        let names: unknown[];
        switch (kind) {
          case "keys":
            names = await app.serviceRecords.suggestKeys(q);
            break;
          case "providers":
            names = await app.serviceRecords.suggestProviders(q);
            break;
          case "work_types":
            names = (await app.serviceRecords.workTypes.suggest(q)).map((w) => w.name);
            break;
          case "charging_sources":
            names = (await app.charging.sources.suggest(q)).map((s) => ({ name: s.name, category: s.category, defaultType: s.defaultType }));
            break;
          case "metrics":
            names = (await app.metrics.list()).filter((m) => m.name.toLowerCase().includes(needle)).map((m) => ({ name: m.name, unit: m.unit }));
            break;
        }
        return ok({ kind, query: q, matches: names.slice(0, limit), more: names.length > limit });
      }),
  );

  // ---- recording -----------------------------------------------------------------------------

  server.registerTool(
    "record_weekly_check",
    {
      title: "Record a weekly check",
      description:
        "Record an odometer reading, optionally with the battery level (state of charge, %), the 12V battery voltage (say whether the car was at rest) and the pack voltage. Odometer is required. Warnings (odometer going backwards or jumping, etc.) are returned and nothing is stored until the owner accepts and you repeat with confirm: true.",
      inputSchema: {
        vehicle: vehicleArg,
        recordedAt: z.string().optional().describe("ISO date-time of the reading, e.g. 2026-03-01T08:00:00Z. Defaults to now."),
        odometer: z.number().describe("Whole distance units, in the vehicle's own unit."),
        socPercent: z.number().optional().describe("Battery level shown in the car, 0 to 100."),
        voltage12V: z.number().optional().describe("12V battery voltage."),
        twelveVoltRestState: z.enum(["at_rest", "not_at_rest"]).optional().describe("Whether the car was at rest when the 12V reading was taken. Needed for the 12V reading to compare fairly."),
        packVoltage: z.number().optional().describe("High-voltage pack voltage."),
        confirm: confirmArg,
        inferred: inferredArg,
      },
      annotations: WRITE,
    },
    (args) =>
      guarded(ctx, "write", async () => {
        const v = await resolveVehicle(app, args.vehicle);
        const { vehicle: _v, confirm, inferred, ...rest } = args;
        const payload = { ...rest, recordedAt: rest.recordedAt ?? new Date().toISOString() };
        return recordWrite(ctx, {
          tool: "record_weekly_check",
          entityType: "weekly_check",
          vehicleId: v.id,
          payload,
          inferred,
          confirm,
          store: () => app.measurements.weeklyCheck(v.id, payload, { confirm: confirm === true }),
          idOf: (value) => value.reading.id,
        });
      }),
  );

  server.registerTool(
    "record_charging_session",
    {
      title: "Record a charging session",
      description:
        "Record one charge. Required: start time, duration, odometer, and the energy from the charger (what the charging app shows, used for cost). For what reached the battery, give EITHER the energy into the battery (only if the car shows it) OR the battery level before and after (startSocPercent and endSocPercent): most cars show only a percentage, and then the energy is worked out from the percentage change and the rated capacity and marked as such. Do not guess a kWh figure for the battery. Use lookup_names (charging_sources) first so the source name matches. Warnings are returned and nothing is stored until the owner accepts and you repeat with confirm: true.",
      inputSchema: {
        vehicle: vehicleArg,
        startedAt: z.string().describe("ISO date-time the charge started."),
        durationMinutes: z.number(),
        chargerEnergyKwh: z.number().describe("kWh drawn from the charger."),
        batteryEnergyKwh: z.number().optional().describe("kWh added to the battery, ONLY if the owner can read it from the car. Many cars show just a battery percentage: then omit this and give startSocPercent and endSocPercent, and it is worked out from them and the rated capacity."),
        odometer: z.number(),
        category: z.enum(["home", "public"]).optional(),
        chargingType: z.enum(["AC", "DC"]).optional(),
        sourceName: z.string().optional().describe("e.g. Home wallbox, or a network name."),
        startSocPercent: z.number().optional().describe("Battery level before charging, %. Required when batteryEnergyKwh is omitted."),
        endSocPercent: z.number().optional().describe("Battery level after charging, %. Required when batteryEnergyKwh is omitted."),
        peakPowerKw: z.number().optional(),
        temperatureC: z.number().optional(),
        cost: costArg,
        confirm: confirmArg,
        inferred: inferredArg,
      },
      annotations: WRITE,
    },
    (args) =>
      guarded(ctx, "write", async () => {
        const v = await resolveVehicle(app, args.vehicle);
        const { vehicle: _v, confirm, inferred, ...payload } = args;
        return recordWrite(ctx, {
          tool: "record_charging_session",
          entityType: "charging_session",
          vehicleId: v.id,
          payload,
          inferred,
          confirm,
          store: () => app.charging.record(v.id, payload, { confirm: confirm === true }),
          idOf: (value) => value.id,
        });
      }),
  );

  server.registerTool(
    "record_service_record",
    {
      title: "Record a service visit",
      description:
        "Record a garage visit: date, odometer, service station and at least one work type (service, wheel alignment, ...). For each work type give the garage's next-due odometer and/or date when known. Add the garage's readings as key/values (use lookup_names for keys; give units; for alignment values set group 'wheel alignment' and phase before/after). Warnings are returned and nothing is stored until the owner accepts and you repeat with confirm: true.",
      inputSchema: {
        vehicle: vehicleArg,
        date: z.string().describe("YYYY-MM-DD."),
        odometer: z.number(),
        provider: z.string().describe("Service station, e.g. BYD Colombo."),
        workTypes: z
          .array(z.union([z.string(), z.object({ name: z.string(), nextDueOdometer: z.number().nullable().optional(), nextDueDate: z.string().nullable().optional().describe("YYYY-MM-DD") })]))
          .describe("Names, or objects with the next-due values."),
        socPercent: z.number().optional(),
        jobNumber: z.string().optional(),
        serviceAdvisor: z.string().optional(),
        technician: z.string().optional(),
        reportVin: z.string().optional(),
        notes: z.string().optional(),
        cost: costArg,
        keyValues: z
          .array(z.object({ key: z.string(), value: z.string(), unit: z.string().optional(), group: z.string().optional(), phase: z.enum(["before", "after"]).optional() }))
          .optional(),
        confirm: confirmArg,
        inferred: inferredArg,
      },
      annotations: WRITE,
    },
    (args) =>
      guarded(ctx, "write", async () => {
        const v = await resolveVehicle(app, args.vehicle);
        const { vehicle: _v, confirm, inferred, ...payload } = args;
        return recordWrite(ctx, {
          tool: "record_service_record",
          entityType: "service_record",
          vehicleId: v.id,
          payload,
          inferred,
          confirm,
          store: () => app.serviceRecords.record(v.id, payload, { confirm: confirm === true }),
          idOf: (value) => value.id,
        });
      }),
  );
}
