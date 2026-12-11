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

// Web adapter: HTTP endpoints for the web UI. Translates requests to core operations.
// No public REST/OpenAPI API in this slice (see docs/stack.md): these endpoints exist for the UI.
import { Hono, type Context } from "hono";
import type { App } from "../../app.js";
import {
  ConflictError,
  IntegrityError,
  InvalidSettingError,
  MAX_ATTACHMENT_BYTES,
  SETTING_DEFINITIONS,
  SETTING_KEYS,
  NotFoundError,
  PackageError,
  ValidationError,
  type WriteResult,
} from "../../core/index.js";

export const WEB_ADAPTER_MODULE = "adapters/web" as const;

/** The most recent of a list, or null. */
function last<T>(items: T[]): T | null {
  return items.length > 0 ? items[items.length - 1]! : null;
}

async function jsonBody(c: Context): Promise<unknown> {
  try {
    return await c.req.json();
  } catch {
    throw new ValidationError([{ field: "body", message: "the request body must be valid JSON" }]);
  }
}

/**
 * A stored write is 201 with the value. A write with warnings is 409 "needs_confirmation" with the
 * warnings and stores nothing; the UI shows them and repeats the same request with ?confirm=true.
 */
function writeResponse<T>(c: Context, result: WriteResult<T>) {
  if (result.status === "stored") return c.json(result, 201);
  return c.json(result, 409);
}

/** The most recent reading that carries a battery level, however old: the odometer history is oldest first. */
function latestSoc(history: Array<{ recordedAt: string; socPercent: number | null }>) {
  for (let i = history.length - 1; i >= 0; i--) {
    const reading = history[i]!;
    if (reading.socPercent !== null) return { percent: reading.socPercent, recordedAt: reading.recordedAt };
  }
  return null;
}

/** The HTTP routes, mounted under /api. */
export function createWebApp(app: App): Hono {
  const api = new Hono();

  api.onError((error, c) => {
    if (error instanceof ValidationError) return c.json({ error: "validation", message: error.message, issues: error.issues }, 422);
    if (error instanceof InvalidSettingError) {
      return c.json({ error: "validation", message: error.message, issues: [{ field: "value", message: error.message.replace(/^Invalid setting "[^"]*": /, "") }] }, 422);
    }
    if (error instanceof PackageError) return c.json({ error: "package", message: error.message }, 422);
    if (error instanceof NotFoundError) return c.json({ error: "not_found", message: error.message }, 404);
    if (error instanceof IntegrityError) return c.json({ error: "integrity", message: error.message }, 500);
    if (error instanceof ConflictError) return c.json({ error: "conflict", message: error.message }, 409);
    // Anything else is a bug or an environment problem: log it, but do not leak its details.
    console.error(error);
    return c.json({ error: "internal", message: "Something went wrong on the server." }, 500);
  });

  // ---- health ---------------------------------------------------------------------------------

  /** For container health checks and monitors: reads the database once, and says nothing about the data. */
  api.get("/health", async (c) => {
    try {
      await app.settings.getAll();
      return c.json({ status: "ok" });
    } catch (error) {
      console.error("Health check failed:", error);
      return c.json({ status: "unavailable" }, 503);
    }
  });

  // ---- vehicles -----------------------------------------------------------------------------

  api.get("/vehicles", async (c) => c.json(await app.vehicles.list()));

  api.post("/vehicles", async (c) => c.json(await app.vehicles.register((await jsonBody(c)) as never), 201));

  api.get("/vehicles/:id", async (c) => c.json(await app.vehicles.get(c.req.param("id"))));

  api.patch("/vehicles/:id", async (c) =>
    c.json(await app.vehicles.update(c.req.param("id"), (await jsonBody(c)) as never)),
  );

  /**
   * Everything the home screen shows in one request: the due list and badge, the latest readings
   * and recent charges, and a snapshot of the analytics that matter most.
   */
  api.get("/vehicles/:id/home", async (c) => {
    const id = c.req.param("id");
    const vehicle = await app.vehicles.get(id);
    const due = await app.due.list(id);
    const history = await app.odometer.history(id);
    const sessions = await app.charging.list(id);
    const efficiency = await app.analytics.efficiency(id);
    const capacity = await app.analytics.capacity(id);
    const perPoint = await app.analytics.chargerEnergyPerPoint(id);

    const latestCapacity = last(capacity.estimates);
    return c.json({
      vehicle,
      due,
      latestReading: last(history),
      latestSoc: latestSoc(history),
      recentSessions: sessions.slice(0, 5),
      snapshot: {
        latestEfficiency: last(efficiency.windows),
        efficiencyWindows: efficiency.windows.length,
        capacity: capacity.forCorrection,
        latestCapacityEstimate: latestCapacity,
        medianChargingEfficiency: efficiency.medianChargingEfficiency,
        /** Charger energy per 1% of battery for the latest qualifying charge: works when the car shows no energy. */
        latestChargerEnergyPerPoint: last(perPoint),
        chargerEnergyPerPointCount: perPoint.length,
      },
    });
  });

  /** One summary per vehicle for the landing dashboard: where it stands, and what needs attention. */
  api.get("/dashboard", async (c) => {
    const vehicles = await app.vehicles.list();
    const cards = [];
    for (const vehicle of vehicles) {
      const history = await app.odometer.history(vehicle.id);
      const due = await app.due.list(vehicle.id);
      const sessions = await app.charging.list(vehicle.id);
      cards.push({
        vehicle,
        latestReading: last(history),
        latestSoc: latestSoc(history),
        dueBadge: due.badge,
        nextDue: due.items[0] ?? null,
        lastCharge: sessions[0] ?? null,
      });
    }
    return c.json(cards);
  });

  /**
   * Every analysis for a vehicle in one request: efficiency, capacity, charging efficiency and power, cell voltage
   * spread, and cost reports for a date range (default: the last 12 months).
   */
  api.get("/vehicles/:id/insights", async (c) => {
    const id = c.req.param("id");
    const today = new Date().toISOString().slice(0, 10);
    const yearAgo = new Date();
    yearAgo.setUTCFullYear(yearAgo.getUTCFullYear() - 1);
    const range = { from: c.req.query("from") ?? yearAgo.toISOString().slice(0, 10), to: c.req.query("to") ?? today };
    if (!/^\d{4}-\d{2}-\d{2}$/.test(range.from) || !/^\d{4}-\d{2}-\d{2}$/.test(range.to) || range.from > range.to) {
      throw new ValidationError([{ field: "range", message: "give a range as from and to dates (YYYY-MM-DD), from not after to" }]);
    }
    const vehicle = await app.vehicles.get(id);
    return c.json({
      vehicle,
      range,
      efficiency: await app.analytics.efficiency(id),
      capacity: await app.analytics.capacity(id),
      chargingEfficiency: await app.analytics.chargingEfficiency(id),
      chargerEnergyPerPoint: await app.analytics.chargerEnergyPerPoint(id),
      chargingPower: await app.analytics.chargingPower(id),
      cellSpread: await app.analytics.cellVoltageSpread(id),
      chargingCosts: await app.analytics.chargingCosts(id, range),
      maintenanceCosts: await app.analytics.maintenanceCosts(id, range),
      runningCost: await app.analytics.runningCost(id, range),
      monthly: await app.analytics.monthlyBreakdown(id, range),
    });
  });

  // ---- odometer and weekly check --------------------------------------------------------------

  api.get("/vehicles/:id/odometer", async (c) => c.json(await app.odometer.history(c.req.param("id"))));

  api.post("/vehicles/:id/weekly-check", async (c) =>
    writeResponse(
      c,
      await app.measurements.weeklyCheck(c.req.param("id"), (await jsonBody(c)) as never, {
        confirm: c.req.query("confirm") === "true",
      }),
    ),
  );

  // ---- charging ---------------------------------------------------------------------------------

  api.get("/vehicles/:id/charging-sessions", async (c) => {
    const query = c.req.query();
    return c.json(
      await app.charging.list(c.req.param("id"), {
        ...(query["from"] ? { from: query["from"] } : {}),
        ...(query["to"] ? { to: query["to"] } : {}),
        ...(query["source"] ? { sourceName: query["source"] } : {}),
        ...(query["category"] ? { category: query["category"] as "home" | "public" } : {}),
        ...(query["type"] ? { chargingType: query["type"] as "AC" | "DC" } : {}),
      }),
    );
  });

  api.post("/vehicles/:id/charging-sessions", async (c) =>
    writeResponse(
      c,
      await app.charging.record(c.req.param("id"), (await jsonBody(c)) as never, {
        confirm: c.req.query("confirm") === "true",
      }),
    ),
  );

  api.get("/charging-sessions/:id", async (c) => c.json(await app.charging.get(c.req.param("id"))));

  /**
   * Saves an edit made from the screens: only the values sent change. Answers like logging a charge does: 200 stored, 409 with
   * the warnings (nothing changed; repeat with ?confirm=true to accept them), 422 with the field messages, 404 for an unknown
   * charge. A number for the battery energy makes it measured; null works it out again from the battery levels.
   */
  api.patch("/charging-sessions/:id", async (c) => {
    const result = await app.charging.update(c.req.param("id"), (await jsonBody(c)) as never, {
      confirm: c.req.query("confirm") === "true",
    });
    return result.status === "stored" ? c.json(result, 200) : c.json(result, 409);
  });

  api.get("/charging-sources/suggest", async (c) => c.json(await app.charging.sources.suggest(c.req.query("q") ?? "")));


  // ---- metrics and trend charts ---------------------------------------------------------------

  /** Every metric with how many points this vehicle has for it, so the chart picker can say which have data. */
  api.get("/vehicles/:id/metrics", async (c) => {
    const id = c.req.param("id");
    const metrics = await app.metrics.list();
    const result = [];
    for (const metric of metrics) {
      const history = await app.metrics.history(id, metric.id);
      result.push({ metric, unit: history.unit, computed: history.computed, pointCount: history.points.length });
    }
    return c.json(result);
  });

  api.get("/vehicles/:id/metrics/:metric/history", async (c) => {
    const query = c.req.query();
    return c.json(
      await app.metrics.history(c.req.param("id"), c.req.param("metric"), {
        ...(query["source"] ? { source: query["source"] } : {}),
        ...(query["from"] ? { from: query["from"] } : {}),
        ...(query["to"] ? { to: query["to"] } : {}),
      }),
    );
  });

  // ---- agent access ---------------------------------------------------------------------------

  api.get("/agent", async (c) => c.json(await app.agent.status()));

  /** Creates (or replaces) the agent's token. The token is in this response and nowhere else. */
  api.post("/agent/token", async (c) => c.json(await app.agent.issueToken(), 201));

  api.patch("/agent/level", async (c) => {
    const body = (await jsonBody(c)) as { level?: unknown };
    return c.json(await app.agent.setLevel(body.level));
  });

  api.get("/agent/audit", async (c) => {
    const limit = Number(c.req.query("limit") ?? 50);
    return c.json(await app.agent.audit.list(Number.isFinite(limit) ? limit : 50, c.req.query("cursor")));
  });

  // ---- export, import, backups, integrity -----------------------------------------------------

  const download = (bytes: Uint8Array, filename: string) =>
    new Response(Buffer.from(bytes), {
      headers: { "content-type": "application/zip", "content-disposition": `attachment; filename="${filename}"`, "content-length": String(bytes.length), "cache-control": "no-store", "x-content-type-options": "nosniff" },
    });
  const today = () => new Date().toISOString().slice(0, 10);

  api.get("/export", async (c) => {
    const { bytes } = await app.portability.exportZip();
    return download(bytes, `vehicle-logbook-export-${today()}.zip`);
  });

  api.get("/export/csv", async (c) => download(await app.portability.csvZip(), `vehicle-logbook-spreadsheets-${today()}.zip`));

  /**
   * The body is the export zip. With dryRun=true it only checks the file and reports. Otherwise the default mode "reject"
   * imports nothing if any record fails; mode=skip imports the valid records and reports what was left out.
   */
  api.post("/import", async (c) => {
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    if (c.req.query("dryRun") === "true") return c.json(await app.portability.previewImport({ zip: bytes }));
    const mode = c.req.query("mode") === "skip" ? "skip" : "reject";
    return c.json(await app.portability.importPackage({ zip: bytes }, mode));
  });

  api.get("/integrity", async (c) => c.json(await app.portability.integrity()));

  api.get("/backups", async (c) => c.json(await app.portability.backups.list()));
  api.post("/backups", async (c) => c.json(await app.portability.backups.create(), 201));
  api.post("/backups/:name/restore", async (c) => {
    const body = (await jsonBody(c)) as { confirm?: unknown };
    if (body.confirm !== true) throw new ValidationError([{ field: "confirm", message: "restoring replaces all current data; confirm to continue" }]);
    return c.json(await app.portability.backups.scheduleRestore(c.req.param("name")));
  });

  /** Permanent. The body must carry the vehicle's exact name. */
  api.post("/vehicles/:id/delete-permanently", async (c) => {
    const body = (await jsonBody(c)) as { confirmName?: unknown };
    return c.json(await app.portability.deleteVehicle(c.req.param("id"), typeof body.confirmName === "string" ? body.confirmName : ""));
  });

  // ---- settings -----------------------------------------------------------------------------

  api.get("/settings", async (c) => {
    const values = await app.settings.getAll();
    return c.json(
      SETTING_KEYS.map((key) => ({
        key,
        description: SETTING_DEFINITIONS[key].description,
        default: SETTING_DEFINITIONS[key].default,
        value: values[key],
      })),
    );
  });

  api.patch("/settings/:key", async (c) => {
    const body = (await jsonBody(c)) as { value?: unknown };
    // A number typed into a form arrives as text; an empty box is not a value.
    const value = typeof body.value === "string" && body.value.trim() !== "" ? Number(body.value) : body.value;
    return c.json({ key: c.req.param("key"), value: await app.settings.set(c.req.param("key"), value) });
  });

  api.post("/settings/:key/reset", async (c) => c.json({ key: c.req.param("key"), value: await app.settings.reset(c.req.param("key")) }));

  // ---- service records ----------------------------------------------------------------------

  api.get("/vehicles/:id/service-records", async (c) => c.json(await app.serviceRecords.list(c.req.param("id"))));

  api.post("/vehicles/:id/service-records", async (c) =>
    writeResponse(
      c,
      await app.serviceRecords.record(c.req.param("id"), (await jsonBody(c)) as never, {
        confirm: c.req.query("confirm") === "true",
      }),
    ),
  );

  api.get("/service-records/:id", async (c) => c.json(await app.serviceRecords.get(c.req.param("id"))));

  /**
   * Saves an edit made from the screens: the visit's changed fields and its readings, together, or not at all.
   * Answers like recording does: 200 stored, 409 with the warnings (nothing changed; repeat with ?confirm=true to accept
   * them), 422 with the field messages, 404 for an unknown visit.
   */
  api.patch("/service-records/:id", async (c) => {
    const result = await app.serviceRecords.edit(c.req.param("id"), (await jsonBody(c)) as never, {
      confirm: c.req.query("confirm") === "true",
    });
    return result.status === "stored" ? c.json(result, 200) : c.json(result, 409);
  });

  api.delete("/service-records/:id", async (c) => {
    const choice = c.req.query("attachments");
    await app.serviceRecords.delete(c.req.param("id"), {
      ...(choice === "delete" || choice === "keep" ? { attachments: choice } : {}),
    });
    return c.body(null, 204);
  });

  /** The names the service form offers as suggestions. */
  api.get("/service-suggestions", async (c) => {
    const q = c.req.query("q") ?? "";
    const workTypes = await app.serviceRecords.workTypes.list();
    return c.json({
      providers: await app.serviceRecords.suggestProviders(q),
      keys: await app.serviceRecords.suggestKeys(q),
      workTypes: workTypes.map((w) => w.name),
    });
  });

  // ---- attachments --------------------------------------------------------------------------

  /**
   * The file is the request body as it is, with its media type in Content-Type and its name in the
   * query. That avoids multipart parsing and keeps the bytes exactly as uploaded.
   */
  api.post("/service-records/:id/attachments", async (c) => {
    const declared = Number(c.req.header("content-length") ?? 0);
    if (declared > MAX_ATTACHMENT_BYTES + 1024) {
      return c.json({ error: "validation", message: "The file is larger than the 20 MB limit.", issues: [{ field: "file", message: "the file is larger than the 20 MB limit" }] }, 413);
    }
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    const attachment = await app.serviceRecords.attachments.add(c.req.param("id"), {
      fileName: c.req.query("filename") ?? "",
      mediaType: c.req.header("content-type") ?? "",
      bytes,
    });
    return c.json(attachment, 201);
  });

  api.get("/attachments/:id", async (c) => {
    const { attachment, bytes } = await app.serviceRecords.attachments.read(c.req.param("id"));
    const encoded = encodeURIComponent(attachment.originalName);
    return new Response(Buffer.from(bytes), {
      headers: {
        "content-type": attachment.mediaType,
        "content-length": String(bytes.length),
        "content-disposition": `inline; filename*=UTF-8''${encoded}`,
        // Stored documents are shown, never run: no sniffing, and no scripts if one is ever opened as a page.
        "x-content-type-options": "nosniff",
        "content-security-policy": "sandbox",
        "cache-control": "private, max-age=3600",
      },
    });
  });

  const root = new Hono();
  root.route("/api", api);
  // An unknown API path is a 404 in JSON, not the app's HTML page.
  root.all("/api/*", (c) => c.json({ error: "not_found", message: "No such endpoint." }, 404));
  return root;
}
