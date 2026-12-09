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

// Tools that change or remove existing records. They never act on the first call: the agent is shown exactly what
// would change, and only a second call with confirm: true does it. Corrections need "write" access, deletions "full".
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { chargingSessionPatchSchema } from "../../core/charging.js";
import { readingPatchSchema } from "../../core/odometer.js";
import { serviceRecordPatchSchema } from "../../core/service-records.js";
import { ValidationError, validationErrorFrom, type WriteResult } from "../../core/index.js";
import { WRITE, fail, guarded, ok, type ToolContext, type ToolResult } from "./tools.js";

const DESTRUCTIVE = { readOnlyHint: false, destructiveHint: true, openWorldHint: false } as const;

const confirmChange = z.boolean().optional().describe("Leave out on the first call to see what would change. Set to true, after the owner agrees, to make the change.");
const costPatch = z.object({ amount: z.number(), currency: z.string() }).nullable().optional().describe("Total cost, or null to clear it.");
const acceptWarnings = z.boolean().optional().describe("Only after a confirmed correction came back with warnings that the owner accepted: repeat the call with confirm: true and acceptWarnings: true.");

interface CorrectionSpec<T> {
  tool: string;
  entityType: string;
  entityId: string;
  vehicleId: string;
  before: unknown;
  changes: Record<string, unknown>;
  parse: (changes: Record<string, unknown>) => void;
  confirm: boolean | undefined;
  accept: boolean | undefined;
  apply: (confirmWarnings: boolean) => Promise<WriteResult<T>>;
}

/** Step 1 (no confirm): show the record and the requested changes. Step 2 (confirm): apply, with core warnings held. */
async function correction<T>(ctx: ToolContext, spec: CorrectionSpec<T>): Promise<ToolResult> {
  if (Object.keys(spec.changes).length === 0) throw new ValidationError([{ field: "changes", message: "give at least one value to change" }]);
  spec.parse(spec.changes);

  if (!spec.confirm) {
    return ok({
      status: "needs_confirmation",
      kind: "correction",
      changed: false,
      current: spec.before,
      requestedChanges: spec.changes,
      next: "Nothing has been changed. Show the owner the current record and the requested changes. Only if they agree, repeat the same call with confirm: true.",
    });
  }
  const result = await spec.apply(spec.accept === true);
  if (result.status === "needs_confirmation") {
    return ok({
      status: "needs_confirmation",
      kind: "warnings",
      changed: false,
      warnings: result.warnings,
      next: "Nothing has been changed. Show these warnings to the owner. Only if they accept, repeat the same call with confirm: true and acceptWarnings: true.",
    });
  }
  await ctx.app.agent.audit.record({
    tool: spec.tool,
    action: "correct",
    entityType: spec.entityType,
    entityId: spec.entityId,
    vehicleId: spec.vehicleId,
    previous: spec.before,
    next: result.value,
  });
  return ok({ status: "corrected", changed: true, previous: spec.before, record: result.value, confirmedWarnings: result.confirmedWarnings });
}

interface DeletionSpec {
  tool: string;
  entityType: string;
  entityId: string;
  vehicleId: string;
  before: unknown;
  confirm: boolean | undefined;
  note?: Record<string, unknown>;
  remove: () => Promise<void>;
}

async function deletion(ctx: ToolContext, spec: DeletionSpec): Promise<ToolResult> {
  if (!spec.confirm) {
    return ok({
      status: "needs_confirmation",
      kind: "deletion",
      deleted: false,
      wouldDelete: spec.before,
      ...spec.note,
      next: "Nothing has been deleted. Show the owner exactly what would be removed. Only if they agree, repeat the same call with confirm: true. Deleting cannot be undone.",
    });
  }
  await spec.remove();
  await ctx.app.agent.audit.record({
    tool: spec.tool,
    action: "delete",
    entityType: spec.entityType,
    entityId: spec.entityId,
    vehicleId: spec.vehicleId,
    previous: spec.before,
    next: null,
  });
  return ok({ status: "deleted", deleted: true, removed: spec.before });
}

const parser = (schema: { safeParse(v: unknown): { success: boolean; error?: unknown } }) => (changes: Record<string, unknown>) => {
  const parsed = schema.safeParse(changes);
  if (!parsed.success) throw validationErrorFrom(parsed.error as never);
};

export function registerChangeTools(server: McpServer, ctx: ToolContext): void {
  const { app } = ctx;

  // ---- corrections (write) ---------------------------------------------------------------------

  server.registerTool(
    "correct_charging_session",
    {
      title: "Correct a charging session",
      description: "Change values of an existing charging session. Give only the fields to change. Two steps: the first call shows the current record and the requested changes and changes nothing; repeat with confirm: true after the owner agrees. Use null to clear an optional value.",
      inputSchema: {
        sessionId: z.string().describe("The session's id, from list_charging_sessions."),
        changes: z.object({
          startedAt: z.string().optional(),
          durationMinutes: z.number().optional(),
          chargerEnergyKwh: z.number().optional(),
          batteryEnergyKwh: z.number().nullable().optional().describe("Energy into the battery as the car shows it, or null to work it out again from the battery levels."),
          odometer: z.number().optional(),
          category: z.enum(["home", "public"]).optional(),
          chargingType: z.enum(["AC", "DC"]).optional(),
          sourceName: z.string().nullable().optional(),
          cost: costPatch,
          peakPowerKw: z.number().nullable().optional(),
          startSocPercent: z.number().nullable().optional(),
          endSocPercent: z.number().nullable().optional(),
          temperatureC: z.number().nullable().optional(),
        }),
        confirm: confirmChange,
        acceptWarnings,
      },
      annotations: WRITE,
    },
    ({ sessionId, changes, confirm, acceptWarnings: accept }) =>
      guarded(ctx, "write", async () => {
        const before = await app.charging.get(sessionId);
        return correction(ctx, {
          tool: "correct_charging_session", entityType: "charging_session", entityId: sessionId, vehicleId: before.vehicleId, before,
          changes, parse: parser(chargingSessionPatchSchema), confirm, accept,
          apply: (c) => app.charging.update(sessionId, changes as never, { confirm: c }),
        });
      }),
  );

  server.registerTool(
    "correct_service_record",
    {
      title: "Correct a service record",
      description: "Change values of an existing service visit (date, odometer, station, work types with next-due values, notes, cost and so on). Give only the fields to change. Two steps: the first call shows the current record and the requested changes and changes nothing; repeat with confirm: true after the owner agrees.",
      inputSchema: {
        recordId: z.string().describe("The record's id, from list_service_records."),
        changes: z.object({
          date: z.string().optional().describe("YYYY-MM-DD"),
          odometer: z.number().optional(),
          provider: z.string().optional(),
          workTypes: z.array(z.union([z.string(), z.object({ name: z.string(), nextDueOdometer: z.number().nullable().optional(), nextDueDate: z.string().nullable().optional() })])).optional().describe("Replaces the whole list of work types."),
          socPercent: z.number().nullable().optional(),
          notes: z.string().nullable().optional(),
          jobNumber: z.string().nullable().optional(),
          serviceAdvisor: z.string().nullable().optional(),
          technician: z.string().nullable().optional(),
          reportVin: z.string().nullable().optional(),
          cost: costPatch,
        }),
        confirm: confirmChange,
        acceptWarnings,
      },
      annotations: WRITE,
    },
    ({ recordId, changes, confirm, acceptWarnings: accept }) =>
      guarded(ctx, "write", async () => {
        const before = await app.serviceRecords.get(recordId);
        return correction(ctx, {
          tool: "correct_service_record", entityType: "service_record", entityId: recordId, vehicleId: before.vehicleId, before,
          changes, parse: parser(serviceRecordPatchSchema), confirm, accept,
          apply: (c) => app.serviceRecords.update(recordId, changes as never, { confirm: c }),
        });
      }),
  );

  server.registerTool(
    "correct_odometer_reading",
    {
      title: "Correct an odometer reading",
      description: "Change a reading that was entered on its own (a weekly check). Readings that belong to a charge or a service are corrected through that charge or service. Two steps, as for the other corrections.",
      inputSchema: {
        readingId: z.string().describe("The reading's id, from list_odometer_readings."),
        changes: z.object({ recordedAt: z.string().optional(), value: z.number().optional(), socPercent: z.number().nullable().optional() }),
        confirm: confirmChange,
        acceptWarnings,
      },
      annotations: WRITE,
    },
    ({ readingId, changes, confirm, acceptWarnings: accept }) =>
      guarded(ctx, "write", async () => {
        const before = await app.odometer.get(readingId);
        return correction(ctx, {
          tool: "correct_odometer_reading", entityType: "odometer_reading", entityId: readingId, vehicleId: before.vehicleId, before,
          changes, parse: parser(readingPatchSchema), confirm, accept,
          apply: (c) => app.odometer.correct(readingId, changes as never, { confirm: c }),
        });
      }),
  );

  // ---- deletions (full) ------------------------------------------------------------------------

  server.registerTool(
    "delete_charging_session",
    {
      title: "Delete a charging session",
      description: "Delete a charging session and the odometer reading it owns. Two steps: the first call returns the record that would be removed and deletes nothing; repeat with confirm: true after the owner agrees. It cannot be undone.",
      inputSchema: { sessionId: z.string(), confirm: confirmChange },
      annotations: DESTRUCTIVE,
    },
    ({ sessionId, confirm }) =>
      guarded(ctx, "full", async () => {
        const before = await app.charging.get(sessionId);
        return deletion(ctx, { tool: "delete_charging_session", entityType: "charging_session", entityId: sessionId, vehicleId: before.vehicleId, before, confirm, remove: () => app.charging.delete(sessionId) });
      }),
  );

  server.registerTool(
    "delete_service_record",
    {
      title: "Delete a service record",
      description: "Delete a service visit with its details, work types and odometer reading. If it has attached documents, say whether to delete them too or keep them (unlinked but still viewable). Two steps: the first call returns what would be removed and deletes nothing; repeat with confirm: true after the owner agrees. It cannot be undone.",
      inputSchema: { recordId: z.string(), attachments: z.enum(["delete", "keep"]).optional().describe("Required when the record has attached documents."), confirm: confirmChange },
      annotations: DESTRUCTIVE,
    },
    ({ recordId, attachments, confirm }) =>
      guarded(ctx, "full", async () => {
        const before = await app.serviceRecords.get(recordId);
        const needsChoice = before.attachments.length > 0 && attachments === undefined;
        if (needsChoice && !confirm) {
          return ok({
            status: "needs_confirmation", kind: "deletion", deleted: false, wouldDelete: before,
            attachmentChoiceNeeded: true,
            next: `This record has ${before.attachments.length} attached document(s). Ask the owner whether to delete them too or keep them, then repeat the call with attachments set to "delete" or "keep", and later with confirm: true.`,
          });
        }
        return deletion(ctx, {
          tool: "delete_service_record", entityType: "service_record", entityId: recordId, vehicleId: before.vehicleId, before, confirm,
          note: attachments ? { attachments } : {},
          remove: () => app.serviceRecords.delete(recordId, attachments ? { attachments } : {}),
        });
      }),
  );

  server.registerTool(
    "delete_odometer_reading",
    {
      title: "Delete an odometer reading",
      description: "Delete a reading that was entered on its own. Readings belonging to a charge or a service go with that charge or service. Two steps, as for the other deletions.",
      inputSchema: { readingId: z.string(), confirm: confirmChange },
      annotations: DESTRUCTIVE,
    },
    ({ readingId, confirm }) =>
      guarded(ctx, "full", async () => {
        const before = await app.odometer.get(readingId);
        return deletion(ctx, { tool: "delete_odometer_reading", entityType: "odometer_reading", entityId: readingId, vehicleId: before.vehicleId, before, confirm, remove: () => app.odometer.remove(readingId) });
      }),
  );

  // ---- attachments (write) ---------------------------------------------------------------------

  server.registerTool(
    "attach_file_to_service_record",
    {
      title: "Attach a file to a service record",
      description: "Attach a garage document (PDF, JPEG, PNG or HEIC, up to 20 MB) to an existing service record. The file is stored unchanged and its contents are not read or interpreted: copy any values from it into the record yourself with the owner's agreement.",
      inputSchema: {
        recordId: z.string(),
        fileName: z.string().describe("e.g. job-card-1042.pdf"),
        mediaType: z.string().describe("e.g. application/pdf"),
        contentBase64: z.string().describe("The file's bytes, base64 encoded."),
      },
      annotations: WRITE,
    },
    ({ recordId, fileName, mediaType, contentBase64 }) =>
      guarded(ctx, "write", async () => {
        const compact = contentBase64.replace(/\s+/g, "");
        if (compact === "" || !/^[A-Za-z0-9+/]*={0,2}$/.test(compact)) {
          return fail("The content is not valid base64.");
        }
        const record = await app.serviceRecords.get(recordId);
        const attachment = await app.serviceRecords.attachments.add(recordId, { fileName, mediaType, bytes: new Uint8Array(Buffer.from(compact, "base64")) });
        const summary = { id: attachment.id, fileName: attachment.originalName, mediaType: attachment.mediaType, sizeBytes: attachment.sizeBytes, serviceRecordId: recordId };
        await app.agent.audit.record({ tool: "attach_file_to_service_record", action: "attach", entityType: "attachment", entityId: attachment.id, vehicleId: record.vehicleId, previous: null, next: summary });
        return ok({ status: "attached", attachment: summary });
      }),
  );
}
