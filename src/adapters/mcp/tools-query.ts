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

// Read-only tools for recent records, trends and analytics. Results are bounded and paged, and analytics always say
// how they were worked out (which energy figure, whether corrected, what was left out).
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { ChargingSession, ServiceRecord } from "../../core/index.js";
import { READ, guarded, ok, resolveVehicle, vehicleArg, type ToolContext } from "./tools.js";

const MAX_PAGE = 50;
const DEFAULT_PAGE = 20;

const limitArg = z.number().int().min(1).max(MAX_PAGE).optional().describe(`How many to return (default ${DEFAULT_PAGE}, at most ${MAX_PAGE}).`);
const cursorArg = z.string().optional().describe("Pass the nextCursor from the previous result to continue where it ended.");

/** One page of an already ordered list. The cursor is the offset of the next item. */
function page<T>(items: T[], limit: number | undefined, cursor: string | undefined) {
  const size = Math.min(limit ?? DEFAULT_PAGE, MAX_PAGE);
  const start = cursor !== undefined && /^\d+$/.test(cursor) ? Number(cursor) : 0;
  const slice = items.slice(start, start + size);
  const next = start + size;
  return { total: items.length, returned: slice.length, items: slice, ...(next < items.length ? { more: true, nextCursor: String(next) } : { more: false }) };
}

const kwh = (wh: number) => Math.round(wh) / 1000;
const money = (minor: number | null, currency: string | null) => (minor === null || currency === null ? null : { amount: minor / 100, currency });

function presentSession(s: ChargingSession) {
  return {
    id: s.id,
    startedAt: s.startedAt,
    durationMinutes: s.durationMinutes,
    chargerEnergyKwh: kwh(s.chargerEnergyWh),
    batteryEnergyKwh: kwh(s.batteryEnergyWh),
    batteryEnergyBasis: s.batteryEnergyBasis === "measured" ? "read from the car" : "worked out from the battery levels and the rated capacity",
    odometer: s.odometer,
    category: s.category,
    chargingType: s.chargingType,
    sourceName: s.sourceName,
    startSocPercent: s.startSocPercent,
    endSocPercent: s.endSocPercent,
    peakPowerKw: s.peakPowerW === null ? null : s.peakPowerW / 1000,
    temperatureC: s.temperatureC,
    cost: money(s.costMinor, s.currency),
    confirmedDespiteWarning: s.confirmedDespiteWarning,
  };
}

function presentRecord(r: ServiceRecord) {
  return {
    id: r.id,
    date: r.date,
    odometer: r.odometer,
    provider: r.provider,
    jobNumber: r.jobNumber,
    serviceAdvisor: r.serviceAdvisor,
    technician: r.technician,
    socPercent: r.socPercent,
    notes: r.notes,
    cost: money(r.costMinor, r.currency),
    workTypes: r.workTypes.map((w) => ({ name: w.name, nextDueOdometer: w.nextDueOdometer, nextDueDate: w.nextDueDate })),
    details: r.keyValues.map((k) => ({ key: k.key, value: k.valueText, unit: k.unit, group: k.groupLabel, phase: k.phase })),
    attachments: r.attachments.map((a) => ({ id: a.id, fileName: a.originalName, mediaType: a.mediaType, sizeBytes: a.sizeBytes })),
  };
}

const dateArg = (what: string) => z.string().optional().describe(`${what} (YYYY-MM-DD).`);

export function registerQueryTools(server: McpServer, ctx: ToolContext): void {
  const { app } = ctx;

  server.registerTool(
    "list_charging_sessions",
    {
      title: "List charging sessions",
      description: "Charging sessions, newest first, in kWh and the vehicle's distance unit. Filter by date range, source, category or type. Paged.",
      inputSchema: {
        vehicle: vehicleArg, from: dateArg("Earliest start date"), to: dateArg("Latest start date"), source: z.string().optional(),
        category: z.enum(["home", "public"]).optional(), chargingType: z.enum(["AC", "DC"]).optional(), limit: limitArg, cursor: cursorArg,
      },
      annotations: READ,
    },
    (a) =>
      guarded(ctx, "read_only", async () => {
        const v = await resolveVehicle(app, a.vehicle);
        const sessions = await app.charging.list(v.id, {
          ...(a.from ? { from: a.from } : {}), ...(a.to ? { to: a.to } : {}), ...(a.source ? { sourceName: a.source } : {}),
          ...(a.category ? { category: a.category } : {}), ...(a.chargingType ? { chargingType: a.chargingType } : {}),
        });
        const { items, ...paging } = page(sessions, a.limit, a.cursor);
        return ok({ vehicle: v.name, distanceUnit: v.distanceUnit, ...paging, sessions: items.map(presentSession) });
      }),
  );

  server.registerTool(
    "list_service_records",
    {
      title: "List service records",
      description: "Service visits, newest first, with work types, next-due values, the garage's readings and attached documents. Paged.",
      inputSchema: { vehicle: vehicleArg, limit: limitArg, cursor: cursorArg },
      annotations: READ,
    },
    (a) =>
      guarded(ctx, "read_only", async () => {
        const v = await resolveVehicle(app, a.vehicle);
        const { items, ...paging } = page(await app.serviceRecords.list(v.id), a.limit, a.cursor);
        return ok({ vehicle: v.name, distanceUnit: v.distanceUnit, ...paging, records: items.map(presentRecord) });
      }),
  );

  server.registerTool(
    "list_odometer_readings",
    {
      title: "List odometer readings",
      description: "Odometer readings, newest first, each with where it came from (a weekly check, a charge, a service). Also returns latestBatteryLevel: the newest known battery level, from a reading or the end of a charge, with when it applies and its source. The ids are what correct_odometer_reading and delete_odometer_reading take. Paged.",
      inputSchema: { vehicle: vehicleArg, limit: limitArg, cursor: cursorArg },
      annotations: READ,
    },
    (a) =>
      guarded(ctx, "read_only", async () => {
        const v = await resolveVehicle(app, a.vehicle);
        const readings = [...(await app.odometer.history(v.id))].reverse();
        const { items, ...paging } = page(readings, a.limit, a.cursor);
        const level = await app.odometer.latestBatteryLevel(v.id);
        return ok({
          vehicle: v.name,
          distanceUnit: v.distanceUnit,
          // The newest known battery level: from a reading, or from the end of a charge (source says which), whichever is newer.
          latestBatteryLevel: level ? { percent: level.percent, at: level.at, source: level.source } : null,
          ...paging,
          readings: items.map((r) => ({ id: r.id, recordedAt: r.recordedAt, value: r.value, socPercent: r.socPercent, origin: r.origin })),
        });
      }),
  );

  server.registerTool(
    "metric_trend",
    {
      title: "Trend of a measurement",
      description: "The readings of one measurement over time (for example '12V battery voltage', 'front left camber', 'energy efficiency (battery-side)'), oldest first, with its unit and limits and where each reading came from. Use lookup_names (metrics) for the names. Paged.",
      inputSchema: { vehicle: vehicleArg, metric: z.string(), from: dateArg("Earliest date"), to: dateArg("Latest date"), source: z.string().optional(), limit: limitArg, cursor: cursorArg },
      annotations: READ,
    },
    (a) =>
      guarded(ctx, "read_only", async () => {
        const v = await resolveVehicle(app, a.vehicle);
        const history = await app.metrics.history(v.id, a.metric, {
          ...(a.from ? { from: `${a.from}T00:00:00.000Z` } : {}), ...(a.to ? { to: `${a.to}T23:59:59.999Z` } : {}), ...(a.source ? { source: a.source } : {}),
        });
        const { items, ...paging } = page(history.points, a.limit, a.cursor);
        return ok({
          vehicle: v.name,
          metric: history.metric.name,
          unit: history.unit,
          computedBySystem: history.computed,
          lowerLimit: history.metric.lowerLimit,
          upperLimit: history.metric.upperLimit,
          ...paging,
          points: items.map((p) => ({ observedAt: p.observedAt, value: p.value, odometer: p.odometer, source: p.source, method: p.method, phase: p.phase, group: p.groupLabel, restState: p.restState, socPercent: p.socPercent, serviceRecordId: p.serviceRecordId })),
        });
      }),
  );

  server.registerTool(
    "energy_efficiency",
    {
      title: "Energy efficiency",
      description:
        "Driving efficiency over windows between odometer readings, newest first. Each window gives battery-side kWh per 100 distance units (energy actually used) and charger-side (including charging loss, when it can be worked out) and says which basis it used, whether it was corrected for the battery level change or is uncorrected and why. The result also says how many reading pairs produced no window of their own (too short, or a reading that went backwards). Efficiency varies with season. Paged.",
      inputSchema: { vehicle: vehicleArg, from: dateArg("Windows ending on or after"), to: dateArg("Windows ending on or before"), limit: limitArg, cursor: cursorArg },
      annotations: READ,
    },
    (a) =>
      guarded(ctx, "read_only", async () => {
        const v = await resolveVehicle(app, a.vehicle);
        const [result, readings, settings] = await Promise.all([app.analytics.efficiency(v.id), app.odometer.history(v.id), app.settings.getAll()]);
        const inRange = (iso: string) => (!a.from || iso.slice(0, 10) >= a.from) && (!a.to || iso.slice(0, 10) <= a.to);
        const windows = result.windows.filter((w) => inRange(w.endAt)).reverse();
        const pairsInRange = readings.filter((r) => inRange(r.recordedAt)).length - 1;
        const { items, ...paging } = page(windows, a.limit, a.cursor);
        return ok({
          vehicle: v.name,
          distanceUnit: v.distanceUnit,
          unitOfResult: `kWh per 100 ${v.distanceUnit}`,
          capacityUsedForCorrection: result.capacity ? { kWh: kwh(result.capacity.capacityWh), source: result.capacity.source } : null,
          omissions: {
            readingPairsInRange: Math.max(0, pairsInRange),
            windowsReturned: windows.length,
            readingPairsWithoutOwnWindow: Math.max(0, pairsInRange - windows.length),
            why: `Windows shorter than ${settings.efficiencyMinWindowDistance} ${v.distanceUnit} are merged with the next, and no window spans a reading that went backwards.`,
          },
          ...paging,
          windows: items.map((w) => ({
            from: w.startAt, to: w.endAt, distance: w.distance, sessionsWithin: w.sessionsWithin,
            batterySidePer100: Math.round(w.batteryPer100 * 100) / 100,
            chargerSidePer100: w.chargerPer100 === null ? null : Math.round(w.chargerPer100 * 100) / 100,
            chargerSideBasis: w.chargerBasis,
            correction: w.correction,
            uncorrectedReason: w.uncorrectedReason,
          })),
        });
      }),
  );

  server.registerTool(
    "charging_costs",
    {
      title: "Charging costs",
      description: "Charging spend over a date range, per currency: total, per kWh of charger energy, and per distance unit. Sessions with no recorded cost are counted separately and left out of the totals, never treated as free.",
      inputSchema: { vehicle: vehicleArg, from: z.string().describe("YYYY-MM-DD"), to: z.string().describe("YYYY-MM-DD") },
      annotations: READ,
    },
    (a) =>
      guarded(ctx, "read_only", async () => {
        const v = await resolveVehicle(app, a.vehicle);
        return ok({ vehicle: v.name, ...(await app.analytics.chargingCosts(v.id, { from: a.from, to: a.to })) });
      }),
  );

  server.registerTool(
    "battery_capacity",
    {
      title: "Battery capacity estimate",
      description: "Estimates of usable battery capacity from charges that changed the displayed battery level by enough. These are estimates from the car's displayed level, NOT a state-of-health reading. Newest first, paged.",
      inputSchema: { vehicle: vehicleArg, limit: limitArg, cursor: cursorArg },
      annotations: READ,
    },
    (a) =>
      guarded(ctx, "read_only", async () => {
        const v = await resolveVehicle(app, a.vehicle);
        const result = await app.analytics.capacity(v.id);
        const { items, ...paging } = page([...result.estimates].reverse(), a.limit, a.cursor);
        return ok({
          vehicle: v.name,
          kind: "estimate from the displayed battery level, not a health reading",
          ratedCapacityKwh: v.ratedCapacityWh === null ? null : kwh(v.ratedCapacityWh),
          usedForCorrection: result.forCorrection ? { kWh: kwh(result.forCorrection.capacityWh), source: result.forCorrection.source } : null,
          ...paging,
          estimates: items,
        });
      }),
  );
}
