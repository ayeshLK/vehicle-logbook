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

import { createHash } from "node:crypto";
import { z } from "zod";
import { validateAttachment, type AttachmentUpload } from "./attachments.js";
import {
  ConflictError,
  IntegrityError,
  NotFoundError,
  ValidationError,
  validationErrorFrom,
} from "./errors.js";
import { assertKeyValueUnit, removeMirroredMeasurement, syncKeyValueMeasurement } from "./measurements.js";
import { keyKey, nameKey, parseNumericValue, visitTimestamp } from "./names.js";
import { checkReadingCandidate, persistReading, type OdometerContext } from "./odometer.js";
import type {
  Attachment,
  AttachmentStore,
  KeyValueChange,
  RecordWorkType,
  Repositories,
  ServiceKeyValue,
  ServiceRecordHead,
  StoredServiceRecord,
  UnitOfWork,
  Vehicle,
  WorkType,
  WorkTypeEntry,
} from "./ports.js";
import type { Warning, WriteOptions, WriteResult } from "./result.js";
import { amountToMinor, costSchema, socSchema } from "./schemas.js";
import type { Settings } from "./settings.js";

// ---- names and values ----------------------------------------------------------------------

export { keyKey, nameKey, parseNumericValue, visitTimestamp } from "./names.js";

function normalizeVin(vin: string): string {
  return vin.replace(/\s+/g, "").toUpperCase();
}

/** Prefix matches first, then other matches, each in their original order. */
function rankSuggestions(candidates: string[], query: string): string[] {
  const q = nameKey(query);
  if (q === "") return candidates;
  const matches = candidates.filter((c) => nameKey(c).includes(q));
  return [...matches.filter((c) => nameKey(c).startsWith(q)), ...matches.filter((c) => !nameKey(c).startsWith(q))];
}

// ---- input schemas -------------------------------------------------------------------------

const required = (what: string) => z.string({ error: `${what} is required` }).trim().min(1, `${what} is required`);
const optionalText = (what: string, max: number) =>
  z.string({ error: `${what} must be text` }).trim().min(1, `${what} cannot be empty`).max(max, `${what} is too long`);

const dateSchema = z.iso.date({ error: "date must be YYYY-MM-DD" });
const odometerSchema = z
  .number({ error: "odometer reading is required" })
  .int("odometer reading must be a whole number")
  .min(0, "odometer reading cannot be negative");
const providerSchema = required("provider").max(120, "provider is too long");
const workTypeNameSchema = required("work type").max(60, "work type is too long");
const vinSchema = optionalText("VIN", 32);

const nextDueOdometerSchema = z
  .number({ error: "next-due odometer must be a number" })
  .int("next-due odometer must be a whole number")
  .min(0, "next-due odometer cannot be negative");
const nextDueDateSchema = z.iso.date({ error: "next-due date must be YYYY-MM-DD" });

/**
 * A work type on a visit: a name, or a name with the garage's next-due odometer and date.
 * On an edit, an omitted next-due value is kept; null clears it.
 */
export const workTypeEntrySchema = z.union([
  workTypeNameSchema,
  z.object({
    name: workTypeNameSchema,
    nextDueOdometer: nextDueOdometerSchema.nullable().optional(),
    nextDueDate: nextDueDateSchema.nullable().optional(),
  }),
]);

export const keyValueInputSchema = z.object({
  key: required("key").max(120, "key is too long"),
  value: required("value").max(1000, "value is too long"),
  unit: optionalText("unit", 30).optional(),
  group: optionalText("group", 80).optional(),
  phase: z.enum(["before", "after"], { error: "phase must be before or after" }).optional(),
});

export const keyValuePatchSchema = z.strictObject({
  key: required("key").max(120, "key is too long").optional(),
  value: required("value").max(1000, "value is too long").optional(),
  unit: optionalText("unit", 30).nullable().optional(),
  group: optionalText("group", 80).nullable().optional(),
  phase: z.enum(["before", "after"], { error: "phase must be before or after" }).nullable().optional(),
  attachmentId: z.string().min(1).nullable().optional(),
});

export const serviceRecordInputSchema = z.object({
  date: dateSchema,
  odometer: odometerSchema,
  provider: providerSchema,
  workTypes: z
    .array(workTypeEntrySchema, { error: "at least one work type is required" })
    .min(1, "at least one work type is required")
    .max(20, "too many work types"),
  socPercent: socSchema.optional(),
  notes: z.string({ error: "notes must be text" }).max(10_000, "notes are too long").optional(),
  jobNumber: optionalText("job number", 60).optional(),
  serviceAdvisor: optionalText("service advisor", 120).optional(),
  technician: optionalText("technician", 120).optional(),
  reportVin: vinSchema.optional(),
  cost: costSchema.optional(),
  keyValues: z.array(keyValueInputSchema).max(200, "too many key/value pairs").optional(),
});

export const serviceRecordPatchSchema = z.strictObject({
  date: dateSchema.optional(),
  odometer: odometerSchema.optional(),
  provider: providerSchema.optional(),
  workTypes: z
    .array(workTypeEntrySchema)
    .min(1, "at least one work type is required")
    .max(20, "too many work types")
    .optional(),
  socPercent: socSchema.nullable().optional(),
  notes: z.string({ error: "notes must be text" }).max(10_000, "notes are too long").nullable().optional(),
  jobNumber: optionalText("job number", 60).nullable().optional(),
  serviceAdvisor: optionalText("service advisor", 120).nullable().optional(),
  technician: optionalText("technician", 120).nullable().optional(),
  reportVin: vinSchema.nullable().optional(),
  cost: costSchema.nullable().optional(),
});

/** What an edit can do to a visit's readings: correct some, add some, remove some. */
export const readingChangesSchema = z.strictObject({
  update: z.array(keyValuePatchSchema.extend({ id: z.string().min(1) })).max(200, "too many readings").optional(),
  add: z.array(keyValueInputSchema).max(200, "too many readings").optional(),
  remove: z.array(z.string().min(1)).max(200, "too many readings").optional(),
});

/** An edit made from the screens: the visit's changed fields, kept flat so a field's message names it plainly, and its readings. */
export const serviceRecordEditSchema = serviceRecordPatchSchema.extend({ readings: readingChangesSchema.optional() });

export type ServiceRecordInput = z.input<typeof serviceRecordInputSchema>;
export type ServiceRecordPatch = z.input<typeof serviceRecordPatchSchema>;
export type KeyValueInput = z.input<typeof keyValueInputSchema>;
export type KeyValuePatch = z.input<typeof keyValuePatchSchema>;
export type ReadingChanges = z.input<typeof readingChangesSchema>;
export type ServiceRecordEdit = z.input<typeof serviceRecordEditSchema>;

/** A record with everything that belongs to it. */
export interface ServiceRecord extends ServiceRecordHead {
  workTypes: RecordWorkType[];
  keyValues: ServiceKeyValue[];
  attachments: Attachment[];
}

export interface DeleteServiceRecordOptions {
  /** What to do with the record's attachments. Required when the record has any. */
  attachments?: "delete" | "keep";
}

// ---- warnings ------------------------------------------------------------------------------

/** Whether a new record looks like one already entered (spec: service-records, duplicates). */
export function isLikelyDuplicateService(
  candidate: Pick<StoredServiceRecord, "jobNumber" | "provider"> & { odometer: number },
  existing: Pick<StoredServiceRecord, "jobNumber" | "provider"> & { odometer: number },
): boolean {
  if (candidate.jobNumber !== null) {
    return existing.jobNumber !== null && nameKey(existing.jobNumber) === nameKey(candidate.jobNumber);
  }
  return nameKey(existing.provider) === nameKey(candidate.provider) && existing.odometer === candidate.odometer;
}

type WorkTypeRef = { kind: "existing"; workType: WorkType } | { kind: "new"; name: string };

/** A work type as the owner supplied it. `undefined` next-due means "not mentioned". */
type WorkTypeChoice = WorkTypeRef & {
  nextDueOdometer: number | null | undefined;
  nextDueDate: string | null | undefined;
};

/** A work type on a draft, with its next-due values settled. */
type DraftWorkType = WorkTypeRef & { nextDueOdometer: number | null; nextDueDate: string | null };

interface Draft {
  date: string;
  odometer: number;
  provider: string;
  workTypes: DraftWorkType[];
  socPercent: number | null;
  notes: string | null;
  jobNumber: string | null;
  serviceAdvisor: string | null;
  technician: string | null;
  reportVin: string | null;
  costMinor: number | null;
  currency: string | null;
}

export interface ServiceRecordServiceDeps {
  uow: UnitOfWork;
  getSettings: () => Promise<Settings>;
  newId: () => string;
  now: () => string;
  attachmentStore: AttachmentStore;
}

export function createServiceRecordService(deps: ServiceRecordServiceDeps) {
  async function requireVehicle(repos: Repositories, id: string): Promise<Vehicle> {
    const vehicle = await repos.vehicles.findById(id);
    if (!vehicle) throw new NotFoundError("Vehicle", id);
    return vehicle;
  }

  async function load(repos: Repositories, id: string): Promise<ServiceRecord> {
    const head = await repos.serviceRecords.findHead(id);
    if (!head) throw new NotFoundError("Service record", id);
    return {
      ...head,
      workTypes: await repos.workTypes.forRecord(id),
      keyValues: await repos.keyValues.listByRecord(id),
      attachments: await repos.attachments.listByRecord(id),
    };
  }

  /** Uses an earlier spelling of the same provider so one station is not recorded several ways. */
  async function canonicalProvider(repos: Repositories, provider: string): Promise<string> {
    const wanted = nameKey(provider);
    const known = (await repos.serviceRecords.providers()).find((p) => nameKey(p) === wanted);
    return known ?? provider.replace(/\s+/g, " ").trim();
  }

  /** Uses an earlier spelling of the same key, for the same reason. */
  async function canonicalKeys(repos: Repositories, keys: string[]): Promise<string[]> {
    const known = new Map((await repos.keyValues.keys()).map((k) => [keyKey(k), k]));
    return keys.map((key) => {
      const identity = keyKey(key);
      const existing = known.get(identity);
      if (existing) return existing;
      const spelled = key.replace(/\s+/g, " ").trim();
      known.set(identity, spelled);
      return spelled;
    });
  }

  async function chooseWorkTypes(
    repos: Repositories,
    entries: Array<z.output<typeof workTypeEntrySchema>>,
  ): Promise<WorkTypeChoice[]> {
    const choices: WorkTypeChoice[] = [];
    const seen = new Set<string>();
    for (const entry of entries) {
      const name = typeof entry === "string" ? entry : entry.name;
      const key = nameKey(name);
      if (seen.has(key)) continue;
      seen.add(key);

      const existing = await repos.workTypes.findByNameKey(key);
      const ref: WorkTypeRef = existing
        ? { kind: "existing", workType: existing }
        : { kind: "new", name: name.replace(/\s+/g, " ").trim() };
      choices.push({
        ...ref,
        nextDueOdometer: typeof entry === "string" ? undefined : entry.nextDueOdometer,
        nextDueDate: typeof entry === "string" ? undefined : entry.nextDueDate,
      });
    }
    return choices;
  }

  /**
   * Settles next-due values: what the owner supplied wins (null clears), and on an edit a work
   * type that was already on the visit keeps its values when none are mentioned.
   */
  function settleNextDue(choices: WorkTypeChoice[], existing: RecordWorkType[]): DraftWorkType[] {
    const previous = new Map(existing.map((w) => [w.id, w]));
    return choices.map((choice) => {
      const before = choice.kind === "existing" ? previous.get(choice.workType.id) : undefined;
      return {
        ...choice,
        nextDueOdometer: choice.nextDueOdometer === undefined ? (before?.nextDueOdometer ?? null) : choice.nextDueOdometer,
        nextDueDate: choice.nextDueDate === undefined ? (before?.nextDueDate ?? null) : choice.nextDueDate,
      };
    });
  }

  async function collectWarnings(
    repos: Repositories,
    settings: Settings,
    vehicle: Vehicle,
    draft: Draft,
    existingId: string | null,
  ): Promise<Warning[]> {
    const warnings: Warning[] = [];

    if (draft.reportVin !== null && vehicle.vin !== null && normalizeVin(draft.reportVin) !== normalizeVin(vehicle.vin)) {
      warnings.push({
        code: "report_vin_mismatch",
        message: `The VIN on the report (${draft.reportVin}) differs from the vehicle's registered VIN (${vehicle.vin}).`,
        details: { reportVin: draft.reportVin, vehicleVin: vehicle.vin },
      });
    }

    for (const workType of draft.workTypes) {
      const name = workType.kind === "existing" ? workType.workType.name : workType.name;
      if (
        (workType.nextDueOdometer !== null && workType.nextDueOdometer < draft.odometer) ||
        (workType.nextDueDate !== null && workType.nextDueDate < draft.date)
      ) {
        warnings.push({
          code: "next_due_before_visit",
          message: `The next-due value for "${name}" is earlier than this visit (odometer ${draft.odometer}, ${draft.date}).`,
          details: { workType: name },
        });
      }
    }

    const sameDay = await repos.serviceRecords.onDate(vehicle.id, draft.date, existingId ?? undefined);
    const duplicate = sameDay.find((other) =>
      isLikelyDuplicateService(
        { jobNumber: draft.jobNumber, provider: draft.provider, odometer: draft.odometer },
        other,
      ),
    );
    if (duplicate) {
      warnings.push({
        code: "possible_duplicate_service",
        message:
          draft.jobNumber !== null
            ? `A service record with job number ${draft.jobNumber} already exists on ${draft.date}.`
            : `A service record from ${draft.provider} at ${draft.odometer} already exists on ${draft.date}.`,
        details: { existingServiceRecordId: duplicate.id },
      });
    }

    const ctx: OdometerContext = { repos, settings, newId: deps.newId, now: deps.now };
    const existingReading = existingId ? await repos.odometer.findByOrigin("service", existingId) : null;
    warnings.push(
      ...(await checkReadingCandidate(
        ctx,
        vehicle,
        { recordedAt: visitTimestamp(draft.date), value: draft.odometer },
        existingReading,
      )),
    );
    return warnings;
  }

  /** Writes the record, its work types, new key/values and the odometer reading it owns. */
  async function persist(
    repos: Repositories,
    settings: Settings,
    vehicle: Vehicle,
    draft: Draft,
    warnings: Warning[],
    existing: ServiceRecordHead | null,
    newKeyValues: Array<{ input: z.output<typeof keyValueInputSchema>; key: string }>,
  ): Promise<ServiceRecord> {
    const now = deps.now();

    const workTypeEntries: WorkTypeEntry[] = [];
    for (const choice of draft.workTypes) {
      let workTypeId: string;
      if (choice.kind === "existing") {
        workTypeId = choice.workType.id;
      } else {
        const created: WorkType = { id: deps.newId(), name: choice.name, nameKey: nameKey(choice.name), createdAt: now };
        await repos.workTypes.insert(created);
        workTypeId = created.id;
      }
      workTypeEntries.push({
        workTypeId,
        nextDueOdometer: choice.nextDueOdometer,
        nextDueDate: choice.nextDueDate,
      });
    }

    const stored: StoredServiceRecord = {
      id: existing?.id ?? deps.newId(),
      vehicleId: vehicle.id,
      date: draft.date,
      provider: draft.provider,
      jobNumber: draft.jobNumber,
      serviceAdvisor: draft.serviceAdvisor,
      technician: draft.technician,
      reportVin: draft.reportVin,
      socPercent: draft.socPercent,
      notes: draft.notes,
      costMinor: draft.costMinor,
      currency: draft.currency,
      confirmedDespiteWarning: warnings.length > 0,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    if (existing) await repos.serviceRecords.update(stored);
    else await repos.serviceRecords.insert(stored);
    await repos.serviceRecords.setWorkTypes(stored.id, workTypeEntries);

    let position = existing ? await repos.keyValues.nextPosition(stored.id) : 0;
    for (const { input, key } of newKeyValues) {
      await repos.keyValues.insert(
        {
          id: deps.newId(),
          serviceRecordId: stored.id,
          key,
          valueText: input.value,
          valueNumber: parseNumericValue(input.value),
          unit: input.unit ?? null,
          groupLabel: input.group ?? null,
          phase: input.phase ?? null,
          attachmentId: null,
          createdAt: now,
          updatedAt: now,
        },
        position++,
      );
    }

    const ctx: OdometerContext = { repos, settings, newId: deps.newId, now: deps.now };
    const existingReading = existing ? await repos.odometer.findByOrigin("service", stored.id) : null;
    await persistReading(
      ctx,
      vehicle,
      {
        recordedAt: visitTimestamp(draft.date),
        value: draft.odometer,
        socPercent: draft.socPercent,
        origin: "service",
        originId: stored.id,
      },
      warnings.filter((w) => w.code.startsWith("odometer_")),
      existingReading,
    );

    // Details whose key is a metric are mirrored as measurements, and follow the visit's date,
    // odometer and state of charge when those change.
    const head = await repos.serviceRecords.findHead(stored.id);
    if (head) {
      for (const kv of await repos.keyValues.listByRecord(stored.id)) {
        await syncKeyValueMeasurement({ repos, newId: deps.newId, now: deps.now }, head, kv);
      }
    }

    return load(repos, stored.id);
  }

  // The three operations on a visit's readings. Each body runs inside a unit of work it is given, so a caller can combine them with
  // other changes in one transaction; the public operations below wrap each in a unit of work of its own.

  /** Adds a reading to an existing visit. */
  async function addKeyValueIn(repos: Repositories, serviceRecordId: string, input: KeyValueInput): Promise<ServiceKeyValue> {
    const parsed = keyValueInputSchema.safeParse(input);
    if (!parsed.success) throw validationErrorFrom(parsed.error);
    if (!(await repos.serviceRecords.findHead(serviceRecordId))) throw new NotFoundError("Service record", serviceRecordId);
    const [key] = await canonicalKeys(repos, [parsed.data.key]);
    await assertKeyValueUnit(repos, parsed.data.key, parseNumericValue(parsed.data.value), parsed.data.unit ?? null);
    const now = deps.now();
    const keyValue: ServiceKeyValue = {
      id: deps.newId(),
      serviceRecordId,
      key: key ?? parsed.data.key,
      valueText: parsed.data.value,
      valueNumber: parseNumericValue(parsed.data.value),
      unit: parsed.data.unit ?? null,
      groupLabel: parsed.data.group ?? null,
      phase: parsed.data.phase ?? null,
      attachmentId: null,
      createdAt: now,
      updatedAt: now,
    };
    await repos.keyValues.insert(keyValue, await repos.keyValues.nextPosition(serviceRecordId));
    const head = await repos.serviceRecords.findHead(serviceRecordId);
    if (head) await syncKeyValueMeasurement({ repos, newId: deps.newId, now: deps.now }, head, keyValue);
    return keyValue;
  }

  /**
   * Corrects a reading. A changed value or unit keeps the previous one in the change history.
   * A reading can be linked to an attachment of the same visit, or unlinked with null.
   */
  async function updateKeyValueIn(repos: Repositories, keyValueId: string, patch: KeyValuePatch): Promise<ServiceKeyValue> {
    const parsed = keyValuePatchSchema.safeParse(patch);
    if (!parsed.success) throw validationErrorFrom(parsed.error);
    const changes = parsed.data;

    const current = await repos.keyValues.findById(keyValueId);
    if (!current) throw new NotFoundError("Key/value", keyValueId);

    let attachmentId = current.attachmentId;
    if (changes.attachmentId !== undefined) {
      if (changes.attachmentId === null) {
        attachmentId = null;
      } else {
        const attachment = await repos.attachments.findById(changes.attachmentId);
        if (!attachment) throw new NotFoundError("Attachment", changes.attachmentId);
        if (attachment.serviceRecordId !== current.serviceRecordId) {
          throw new ConflictError("A detail can only be linked to an attachment of the same service record.");
        }
        attachmentId = attachment.id;
      }
    }

    let key = current.key;
    if (changes.key !== undefined) {
      const [canonical] = await canonicalKeys(repos, [changes.key]);
      key = canonical ?? changes.key;
    }

    const now = deps.now();
    const valueText = changes.value ?? current.valueText;
    const unit = changes.unit === undefined ? current.unit : changes.unit;
    const updated: ServiceKeyValue = {
      ...current,
      key,
      valueText,
      valueNumber: parseNumericValue(valueText),
      unit,
      groupLabel: changes.group === undefined ? current.groupLabel : changes.group,
      phase: changes.phase === undefined ? current.phase : changes.phase,
      attachmentId,
      updatedAt: now,
    };

    await assertKeyValueUnit(repos, key, updated.valueNumber, unit);

    if (valueText !== current.valueText || unit !== current.unit) {
      await repos.keyValues.insertChange({
        id: deps.newId(),
        keyValueId,
        changedAt: now,
        previousValueText: current.valueText,
        previousUnit: current.unit,
        newValueText: valueText,
        newUnit: unit,
      });
    }
    await repos.keyValues.update(updated);
    const head = await repos.serviceRecords.findHead(updated.serviceRecordId);
    if (head) await syncKeyValueMeasurement({ repos, newId: deps.newId, now: deps.now }, head, updated);
    return updated;
  }

  /** Removes a reading, and the measurement that mirrors it. */
  async function removeKeyValueIn(repos: Repositories, keyValueId: string): Promise<void> {
    if (!(await repos.keyValues.findById(keyValueId))) throw new NotFoundError("Key/value", keyValueId);
    // The measurement that mirrors the detail goes with it.
    await removeMirroredMeasurement(repos, keyValueId);
    await repos.keyValues.delete(keyValueId);
  }

  const keyValues = {
    /** Adds a detail to an existing record. */
    add(serviceRecordId: string, input: KeyValueInput): Promise<ServiceKeyValue> {
      return deps.uow.run((repos) => addKeyValueIn(repos, serviceRecordId, input));
    },

    /**
     * Corrects a detail. A changed value or unit keeps the previous one in the change history.
     * A detail can be linked to an attachment of the same record, or unlinked with null.
     */
    update(keyValueId: string, patch: KeyValuePatch): Promise<ServiceKeyValue> {
      return deps.uow.run((repos) => updateKeyValueIn(repos, keyValueId, patch));
    },

    async remove(keyValueId: string): Promise<void> {
      await deps.uow.run((repos) => removeKeyValueIn(repos, keyValueId));
    },

    /** Earlier values of a detail, oldest first. */
    async history(keyValueId: string): Promise<KeyValueChange[]> {
      return deps.uow.run(async (repos) => {
        if (!(await repos.keyValues.findById(keyValueId))) throw new NotFoundError("Key/value", keyValueId);
        return repos.keyValues.changesOf(keyValueId);
      });
    },
  };

  const attachments = {
    /** Stores a document unmodified and links it to a service record. */
    async add(serviceRecordId: string, upload: AttachmentUpload): Promise<Attachment> {
      const validated = validateAttachment(upload);
      await deps.uow.run(async (repos) => {
        if (!(await repos.serviceRecords.findHead(serviceRecordId))) throw new NotFoundError("Service record", serviceRecordId);
      });

      const id = deps.newId();
      const attachment: Attachment = {
        id,
        serviceRecordId,
        originalName: validated.fileName,
        mediaType: validated.mediaType,
        sizeBytes: validated.sizeBytes,
        checksumSha256: validated.checksumSha256,
        storageName: id,
        createdAt: deps.now(),
      };

      await deps.attachmentStore.write(attachment.storageName, upload.bytes);
      try {
        await deps.uow.run((repos) => repos.attachments.insert(attachment));
      } catch (error) {
        await deps.attachmentStore.delete(attachment.storageName);
        throw error;
      }
      return attachment;
    },

    /** The file exactly as it was uploaded. Refuses a file whose bytes no longer match its checksum. */
    async read(attachmentId: string): Promise<{ attachment: Attachment; bytes: Uint8Array }> {
      const attachment = await deps.uow.run((repos) => repos.attachments.findById(attachmentId));
      if (!attachment) throw new NotFoundError("Attachment", attachmentId);

      const bytes = await deps.attachmentStore.read(attachment.storageName);
      const checksum = createHash("sha256").update(bytes).digest("hex");
      if (checksum !== attachment.checksumSha256) {
        throw new IntegrityError(`Attachment "${attachment.originalName}" has changed since it was stored.`);
      }
      return { attachment, bytes };
    },

    async list(serviceRecordId: string): Promise<Attachment[]> {
      return deps.uow.run((repos) => repos.attachments.listByRecord(serviceRecordId));
    },

    /** Kept attachments whose record was deleted. */
    async listUnlinked(): Promise<Attachment[]> {
      return deps.uow.run((repos) => repos.attachments.listUnlinked());
    },

    /** Attaches a kept attachment to another record. */
    async relink(attachmentId: string, serviceRecordId: string): Promise<Attachment> {
      return deps.uow.run(async (repos) => {
        const attachment = await repos.attachments.findById(attachmentId);
        if (!attachment) throw new NotFoundError("Attachment", attachmentId);
        if (attachment.serviceRecordId !== null) {
          throw new ConflictError("This attachment already belongs to a service record.");
        }
        if (!(await repos.serviceRecords.findHead(serviceRecordId))) throw new NotFoundError("Service record", serviceRecordId);
        await repos.attachments.setRecord(attachmentId, serviceRecordId);
        return { ...attachment, serviceRecordId };
      });
    },
  };

  const workTypes = {
    async list(): Promise<WorkType[]> {
      return deps.uow.run((repos) => repos.workTypes.list());
    },

    /** Existing work types whose names match what has been typed, best matches first. */
    async suggest(query: string): Promise<WorkType[]> {
      const all = await deps.uow.run((repos) => repos.workTypes.list());
      const ranked = rankSuggestions(all.map((w) => w.name), query);
      return ranked.map((name) => all.find((w) => w.name === name)!);
    },

    /** Adds a work type, or returns the existing one of that name. */
    async add(name: string): Promise<WorkType> {
      const parsed = workTypeNameSchema.safeParse(name);
      if (!parsed.success) throw validationErrorFrom(parsed.error);
      return deps.uow.run(async (repos) => {
        const key = nameKey(parsed.data);
        const existing = await repos.workTypes.findByNameKey(key);
        if (existing) return existing;
        const created: WorkType = {
          id: deps.newId(),
          name: parsed.data.replace(/\s+/g, " "),
          nameKey: key,
          createdAt: deps.now(),
        };
        await repos.workTypes.insert(created);
        return created;
      });
    },
  };

  /** Corrects a visit inside the unit of work it is given. Every check runs again, and the linked odometer reading follows. */
  async function updateIn(
    repos: Repositories,
    settings: Settings,
    recordId: string,
    changes: z.output<typeof serviceRecordPatchSchema>,
    options: WriteOptions,
  ): Promise<WriteResult<ServiceRecord>> {
    const existing = await repos.serviceRecords.findHead(recordId);
    if (!existing) throw new NotFoundError("Service record", recordId);
    const vehicle = await requireVehicle(repos, existing.vehicleId);

    const currentWorkTypes = await repos.workTypes.forRecord(recordId);
    const workTypes: DraftWorkType[] =
      changes.workTypes === undefined
        ? currentWorkTypes.map((workType) => ({
            kind: "existing",
            workType,
            nextDueOdometer: workType.nextDueOdometer,
            nextDueDate: workType.nextDueDate,
          }))
        : settleNextDue(await chooseWorkTypes(repos, changes.workTypes), currentWorkTypes);

    const draft: Draft = {
      date: changes.date ?? existing.date,
      odometer: changes.odometer ?? existing.odometer,
      provider: changes.provider === undefined ? existing.provider : await canonicalProvider(repos, changes.provider),
      workTypes,
      socPercent: changes.socPercent === undefined ? existing.socPercent : changes.socPercent,
      notes: changes.notes === undefined ? existing.notes : changes.notes === "" ? null : changes.notes,
      jobNumber: changes.jobNumber === undefined ? existing.jobNumber : changes.jobNumber,
      serviceAdvisor: changes.serviceAdvisor === undefined ? existing.serviceAdvisor : changes.serviceAdvisor,
      technician: changes.technician === undefined ? existing.technician : changes.technician,
      reportVin: changes.reportVin === undefined ? existing.reportVin : changes.reportVin,
      costMinor:
        changes.cost === undefined ? existing.costMinor : changes.cost === null ? null : amountToMinor(changes.cost.amount),
      currency: changes.cost === undefined ? existing.currency : changes.cost === null ? null : changes.cost.currency,
    };

    const warnings = await collectWarnings(repos, settings, vehicle, draft, existing.id);
    if (warnings.length > 0 && !options.confirm) return { status: "needs_confirmation", warnings };

    const record = await persist(repos, settings, vehicle, draft, warnings, existing, []);
    return { status: "stored", value: record, confirmedWarnings: warnings };
  }

  /** A reading must belong to the visit being edited, so an edit can never reach another visit's readings. */
  async function requireReadingOf(repos: Repositories, recordId: string, keyValueId: string): Promise<void> {
    const reading = await repos.keyValues.findById(keyValueId);
    if (!reading || reading.serviceRecordId !== recordId) throw new NotFoundError("Key/value", keyValueId);
  }

  return {
    keyValues,
    attachments,
    workTypes,

    /**
     * Records a visit, its odometer reading and any details, in one transaction. Warnings from
     * the record and from its odometer reading come back together; nothing is stored until the
     * call is repeated with confirm.
     */
    async record(
      vehicleId: string,
      input: ServiceRecordInput,
      options: WriteOptions = {},
    ): Promise<WriteResult<ServiceRecord>> {
      const parsed = serviceRecordInputSchema.safeParse(input);
      if (!parsed.success) throw validationErrorFrom(parsed.error);
      const data = parsed.data;

      const settings = await deps.getSettings();
      return deps.uow.run(async (repos): Promise<WriteResult<ServiceRecord>> => {
        const vehicle = await requireVehicle(repos, vehicleId);

        const draft: Draft = {
          date: data.date,
          odometer: data.odometer,
          provider: await canonicalProvider(repos, data.provider),
          workTypes: settleNextDue(await chooseWorkTypes(repos, data.workTypes), []),
          socPercent: data.socPercent ?? null,
          notes: data.notes === undefined || data.notes === "" ? null : data.notes,
          jobNumber: data.jobNumber ?? null,
          serviceAdvisor: data.serviceAdvisor ?? null,
          technician: data.technician ?? null,
          reportVin: data.reportVin ?? null,
          costMinor: data.cost ? amountToMinor(data.cost.amount) : null,
          currency: data.cost ? data.cost.currency : null,
        };

        // A detail whose key is a metric must be in that metric's unit; this is checked before
        // anything is written so a wrong unit is never half-saved.
        for (const kv of data.keyValues ?? []) {
          await assertKeyValueUnit(repos, kv.key, parseNumericValue(kv.value), kv.unit ?? null);
        }

        const warnings = await collectWarnings(repos, settings, vehicle, draft, null);
        if (warnings.length > 0 && !options.confirm) return { status: "needs_confirmation", warnings };

        const inputs = data.keyValues ?? [];
        const keys = await canonicalKeys(
          repos,
          inputs.map((kv) => kv.key),
        );
        const record = await persist(
          repos,
          settings,
          vehicle,
          draft,
          warnings,
          null,
          inputs.map((input, i) => ({ input, key: keys[i] ?? input.key })),
        );
        return { status: "stored", value: record, confirmedWarnings: warnings };
      });
    },

    /** Corrects a visit. Every check runs again, and the linked odometer reading follows. */
    async update(
      recordId: string,
      patch: ServiceRecordPatch,
      options: WriteOptions = {},
    ): Promise<WriteResult<ServiceRecord>> {
      const parsed = serviceRecordPatchSchema.safeParse(patch);
      if (!parsed.success) throw validationErrorFrom(parsed.error);
      const settings = await deps.getSettings();
      return deps.uow.run((repos) => updateIn(repos, settings, recordId, parsed.data, options));
    },

    /**
     * Saves an edit made from the screens: the visit's changed fields and its readings together. Every check runs first and a warning is
     * answered before anything is written; then everything is applied in one transaction, so a refused reading leaves the visit and all
     * its readings exactly as they were.
     */
    async edit(recordId: string, edit: ServiceRecordEdit, options: WriteOptions = {}): Promise<WriteResult<ServiceRecord>> {
      const parsed = serviceRecordEditSchema.safeParse(edit);
      if (!parsed.success) throw validationErrorFrom(parsed.error);
      const { readings, ...visit } = parsed.data;
      const settings = await deps.getSettings();
      return deps.uow.run(async (repos): Promise<WriteResult<ServiceRecord>> => {
        let confirmedWarnings: Warning[] = [];
        if (Object.keys(visit).length > 0) {
          const result = await updateIn(repos, settings, recordId, visit, options);
          if (result.status === "needs_confirmation") return result;
          confirmedWarnings = result.confirmedWarnings;
        } else if (!(await repos.serviceRecords.findHead(recordId))) {
          throw new NotFoundError("Service record", recordId);
        }

        for (const { id, ...patch } of readings?.update ?? []) {
          await requireReadingOf(repos, recordId, id);
          await updateKeyValueIn(repos, id, patch);
        }
        for (const input of readings?.add ?? []) await addKeyValueIn(repos, recordId, input);
        for (const id of readings?.remove ?? []) {
          await requireReadingOf(repos, recordId, id);
          await removeKeyValueIn(repos, id);
        }
        return { status: "stored", value: await load(repos, recordId), confirmedWarnings };
      });
    },

    /**
     * Deletes a visit with its details, work types and the odometer reading it owns. Attachments
     * are deleted or kept (unlinked, still viewable) as the owner chooses; the choice is required
     * when the record has any.
     */
    async delete(recordId: string, options: DeleteServiceRecordOptions = {}): Promise<void> {
      const filesToRemove = await deps.uow.run(async (repos) => {
        const head = await repos.serviceRecords.findHead(recordId);
        if (!head) throw new NotFoundError("Service record", recordId);

        const attached = await repos.attachments.listByRecord(recordId);
        if (attached.length > 0 && options.attachments === undefined) {
          throw new ValidationError([
            {
              field: "attachments",
              message: `choose whether to delete or keep the ${attached.length} attachment${attached.length === 1 ? "" : "s"}`,
            },
          ]);
        }

        // Measurements that mirror the record's details go with them; measurements recorded on
        // their own are kept, only detached from the deleted record.
        await repos.measurements.deleteMirroredByRecord(recordId);
        await repos.measurements.unlinkRecord(recordId);
        // Details go first: they may point at attachments.
        await repos.keyValues.deleteByRecord(recordId);
        const reading = await repos.odometer.findByOrigin("service", recordId);
        if (reading) await repos.odometer.delete(reading.id);

        const files: string[] = [];
        for (const attachment of attached) {
          if (options.attachments === "delete") {
            await repos.attachments.delete(attachment.id);
            files.push(attachment.storageName);
          } else {
            await repos.attachments.setRecord(attachment.id, null);
          }
        }
        await repos.serviceRecords.delete(recordId);
        return files;
      });

      // Files are removed only after the database change has committed.
      for (const storageName of filesToRemove) await deps.attachmentStore.delete(storageName);
    },

    async get(recordId: string): Promise<ServiceRecord> {
      return deps.uow.run((repos) => load(repos, recordId));
    },

    /** A vehicle's service records, newest visit first. */
    async list(vehicleId: string): Promise<ServiceRecord[]> {
      return deps.uow.run(async (repos) => {
        await requireVehicle(repos, vehicleId);
        const heads = await repos.serviceRecords.listHeads(vehicleId);
        return Promise.all(heads.map((head) => load(repos, head.id)));
      });
    },

    /** Provider names used before that match what has been typed. */
    async suggestProviders(query: string): Promise<string[]> {
      return rankSuggestions(await deps.uow.run((repos) => repos.serviceRecords.providers()), query);
    },

    /** Keys used before that match what has been typed. */
    async suggestKeys(query: string): Promise<string[]> {
      return rankSuggestions(await deps.uow.run((repos) => repos.keyValues.keys()), query);
    },
  };
}

export type ServiceRecordService = ReturnType<typeof createServiceRecordService>;
