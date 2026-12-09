import type { Kysely, Selectable } from "kysely";
import { keyKey } from "../core/names.js";
import type {
  Attachment,
  AttachmentRepository,
  KeyValueChange,
  KeyValueRepository,
  ServiceKeyValue,
  ServiceRecordHead,
  ServiceRecordRepository,
  StoredServiceRecord,
  WorkType,
  WorkTypeRepository,
} from "../core/ports.js";
import type {
  AttachmentsTable,
  Database,
  ServiceKeyValueChangesTable,
  ServiceKeyValuesTable,
  ServiceRecordsTable,
  WorkTypesTable,
} from "./schema.js";

// ---- work types -----------------------------------------------------------------------------

function workTypeToDomain(row: Selectable<WorkTypesTable>): WorkType {
  return { id: row.id, name: row.name, nameKey: row.name_key, createdAt: row.created_at };
}

export function createWorkTypeRepository(db: Kysely<Database>): WorkTypeRepository {
  return {
    async insert(workType) {
      await db
        .insertInto("work_types")
        .values({ id: workType.id, name: workType.name, name_key: workType.nameKey, created_at: workType.createdAt })
        .execute();
    },
    async findByNameKey(nameKey) {
      const row = await db.selectFrom("work_types").selectAll().where("name_key", "=", nameKey).executeTakeFirst();
      return row ? workTypeToDomain(row) : null;
    },
    async list() {
      const rows = await db.selectFrom("work_types").selectAll().orderBy("name_key", "asc").execute();
      return rows.map(workTypeToDomain);
    },
    async forRecord(serviceRecordId) {
      const rows = await db
        .selectFrom("service_record_work_types as link")
        .innerJoin("work_types as wt", "wt.id", "link.work_type_id")
        .selectAll("wt")
        .select(["link.next_due_odometer", "link.next_due_date"])
        .where("link.service_record_id", "=", serviceRecordId)
        .orderBy("wt.name_key", "asc")
        .execute();
      return rows.map((row) => ({
        ...workTypeToDomain(row),
        nextDueOdometer: row.next_due_odometer,
        nextDueDate: row.next_due_date,
      }));
    },
  };
}

// ---- service records ------------------------------------------------------------------------

function recordToRow(record: StoredServiceRecord): Selectable<ServiceRecordsTable> {
  return {
    id: record.id,
    vehicle_id: record.vehicleId,
    serviced_on: record.date,
    provider: record.provider,
    job_number: record.jobNumber,
    service_advisor: record.serviceAdvisor,
    technician: record.technician,
    report_vin: record.reportVin,
    soc_percent: record.socPercent,
    notes: record.notes,
    cost_minor: record.costMinor,
    currency: record.currency,
    confirmed_despite_warning: record.confirmedDespiteWarning ? 1 : 0,
    created_at: record.createdAt,
    updated_at: record.updatedAt,
  };
}

/** A record joined with the odometer reading it owns. */
function headQuery(db: Kysely<Database>) {
  return db
    .selectFrom("service_records as s")
    .leftJoin("odometer_readings as r", (join) =>
      join.onRef("r.origin_id", "=", "s.id").on("r.origin", "=", "service"),
    )
    .selectAll("s")
    .select("r.value as odometer");
}

type HeadRow = Awaited<ReturnType<ReturnType<typeof headQuery>["execute"]>>[number];

function headToDomain(row: HeadRow): ServiceRecordHead {
  if (row.odometer === null) {
    throw new Error(`Service record ${row.id} has no odometer reading; the history is inconsistent.`);
  }
  return {
    id: row.id,
    vehicleId: row.vehicle_id,
    date: row.serviced_on,
    provider: row.provider,
    jobNumber: row.job_number,
    serviceAdvisor: row.service_advisor,
    technician: row.technician,
    reportVin: row.report_vin,
    socPercent: row.soc_percent,
    notes: row.notes,
    costMinor: row.cost_minor,
    currency: row.currency,
    confirmedDespiteWarning: row.confirmed_despite_warning === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    odometer: row.odometer,
  };
}

export function createServiceRecordRepository(db: Kysely<Database>): ServiceRecordRepository {
  return {
    async insert(record) {
      await db.insertInto("service_records").values(recordToRow(record)).execute();
    },

    async update(record) {
      const { id, ...changes } = recordToRow(record);
      await db.updateTable("service_records").set(changes).where("id", "=", id).execute();
    },

    async delete(id) {
      await db.deleteFrom("service_record_work_types").where("service_record_id", "=", id).execute();
      await db.deleteFrom("service_records").where("id", "=", id).execute();
    },

    async findHead(id) {
      const row = await headQuery(db).where("s.id", "=", id).executeTakeFirst();
      return row ? headToDomain(row) : null;
    },

    async listHeads(vehicleId) {
      const rows = await headQuery(db)
        .where("s.vehicle_id", "=", vehicleId)
        .orderBy("s.serviced_on", "desc")
        .orderBy("s.created_at", "desc")
        .execute();
      return rows.map(headToDomain);
    },

    async onDate(vehicleId, date, excludeId) {
      let query = headQuery(db).where("s.vehicle_id", "=", vehicleId).where("s.serviced_on", "=", date);
      if (excludeId !== undefined) query = query.where("s.id", "<>", excludeId);
      return (await query.execute()).map(headToDomain);
    },

    async providers() {
      const rows = await db
        .selectFrom("service_records")
        .select("provider")
        .distinct()
        .orderBy("provider", "asc")
        .execute();
      return rows.map((r) => r.provider);
    },

    async setWorkTypes(serviceRecordId, entries) {
      await db.deleteFrom("service_record_work_types").where("service_record_id", "=", serviceRecordId).execute();
      if (entries.length === 0) return;
      await db
        .insertInto("service_record_work_types")
        .values(
          entries.map((entry) => ({
            service_record_id: serviceRecordId,
            work_type_id: entry.workTypeId,
            next_due_odometer: entry.nextDueOdometer,
            next_due_date: entry.nextDueDate,
          })),
        )
        .execute();
    },

    async nextDueEntries(vehicleId) {
      const rows = await db
        .selectFrom("service_record_work_types as link")
        .innerJoin("service_records as s", "s.id", "link.service_record_id")
        .innerJoin("work_types as wt", "wt.id", "link.work_type_id")
        .select([
          "s.id as record_id",
          "s.serviced_on",
          "s.created_at",
          "wt.id as work_type_id",
          "wt.name as work_type_name",
          "link.next_due_odometer",
          "link.next_due_date",
        ])
        .where("s.vehicle_id", "=", vehicleId)
        .where((eb) => eb.or([eb("link.next_due_odometer", "is not", null), eb("link.next_due_date", "is not", null)]))
        .execute();
      return rows.map((row) => ({
        serviceRecordId: row.record_id,
        visitDate: row.serviced_on,
        recordCreatedAt: row.created_at,
        workTypeId: row.work_type_id,
        workTypeName: row.work_type_name,
        nextDueOdometer: row.next_due_odometer,
        nextDueDate: row.next_due_date,
      }));
    },
  };
}

// ---- key/values -----------------------------------------------------------------------------

function keyValueToDomain(row: Selectable<ServiceKeyValuesTable>): ServiceKeyValue {
  return {
    id: row.id,
    serviceRecordId: row.service_record_id,
    key: row.key,
    valueText: row.value_text,
    valueNumber: row.value_number,
    unit: row.unit,
    groupLabel: row.group_label,
    phase: row.phase,
    attachmentId: row.attachment_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function keyValueToRow(kv: ServiceKeyValue, position: number): Selectable<ServiceKeyValuesTable> {
  return {
    id: kv.id,
    service_record_id: kv.serviceRecordId,
    position,
    key: kv.key,
    key_key: keyKey(kv.key),
    value_text: kv.valueText,
    value_number: kv.valueNumber,
    unit: kv.unit,
    group_label: kv.groupLabel,
    phase: kv.phase,
    attachment_id: kv.attachmentId,
    created_at: kv.createdAt,
    updated_at: kv.updatedAt,
  };
}

function changeToDomain(row: Selectable<ServiceKeyValueChangesTable>): KeyValueChange {
  return {
    id: row.id,
    keyValueId: row.key_value_id,
    changedAt: row.changed_at,
    previousValueText: row.previous_value_text,
    previousUnit: row.previous_unit,
    newValueText: row.new_value_text,
    newUnit: row.new_unit,
  };
}

export function createKeyValueRepository(db: Kysely<Database>): KeyValueRepository {
  return {
    async insert(keyValue, position) {
      await db.insertInto("service_key_values").values(keyValueToRow(keyValue, position)).execute();
    },

    async update(keyValue) {
      // Position is not part of the domain object and never changes on update.
      const { id, position: _position, ...changes } = keyValueToRow(keyValue, 0);
      await db.updateTable("service_key_values").set(changes).where("id", "=", id).execute();
    },

    async delete(id) {
      await db.deleteFrom("service_key_value_changes").where("key_value_id", "=", id).execute();
      await db.deleteFrom("service_key_values").where("id", "=", id).execute();
    },

    async findById(id) {
      const row = await db.selectFrom("service_key_values").selectAll().where("id", "=", id).executeTakeFirst();
      return row ? keyValueToDomain(row) : null;
    },

    async listByRecord(serviceRecordId) {
      const rows = await db
        .selectFrom("service_key_values")
        .selectAll()
        .where("service_record_id", "=", serviceRecordId)
        .orderBy("position", "asc")
        .execute();
      return rows.map(keyValueToDomain);
    },

    async listByKey(keyIdentity) {
      const rows = await db
        .selectFrom("service_key_values as kv")
        .innerJoin("service_records as s", "s.id", "kv.service_record_id")
        .selectAll("kv")
        .where("kv.key_key", "=", keyIdentity)
        .orderBy("s.serviced_on", "asc")
        .orderBy("kv.created_at", "asc")
        .orderBy("kv.position", "asc")
        .execute();
      return rows.map(keyValueToDomain);
    },

    async nextPosition(serviceRecordId) {
      const row = await db
        .selectFrom("service_key_values")
        .select((eb) => eb.fn.max("position").as("max"))
        .where("service_record_id", "=", serviceRecordId)
        .executeTakeFirst();
      return (row?.max ?? -1) + 1;
    },

    async deleteByRecord(serviceRecordId) {
      const ids = (
        await db.selectFrom("service_key_values").select("id").where("service_record_id", "=", serviceRecordId).execute()
      ).map((r) => r.id);
      if (ids.length === 0) return;
      await db.deleteFrom("service_key_value_changes").where("key_value_id", "in", ids).execute();
      await db.deleteFrom("service_key_values").where("service_record_id", "=", serviceRecordId).execute();
    },

    async insertChange(change) {
      await db
        .insertInto("service_key_value_changes")
        .values({
          id: change.id,
          key_value_id: change.keyValueId,
          changed_at: change.changedAt,
          previous_value_text: change.previousValueText,
          previous_unit: change.previousUnit,
          new_value_text: change.newValueText,
          new_unit: change.newUnit,
        })
        .execute();
    },

    async changesOf(keyValueId) {
      const rows = await db
        .selectFrom("service_key_value_changes")
        .selectAll()
        .where("key_value_id", "=", keyValueId)
        .orderBy("changed_at", "asc")
        .orderBy("id", "asc")
        .execute();
      return rows.map(changeToDomain);
    },

    async keys() {
      // For each normalised key, the spelling used first, so suggestions stay stable.
      const rows = await db
        .selectFrom("service_key_values")
        .select(["key", "key_key", "created_at"])
        .orderBy("created_at", "asc")
        .orderBy("position", "asc")
        .execute();
      const seen = new Map<string, string>();
      for (const row of rows) if (!seen.has(row.key_key)) seen.set(row.key_key, row.key);
      return [...seen.values()];
    },
  };
}

// ---- attachments ----------------------------------------------------------------------------

function attachmentToDomain(row: Selectable<AttachmentsTable>): Attachment {
  return {
    id: row.id,
    serviceRecordId: row.service_record_id,
    originalName: row.original_name,
    mediaType: row.media_type,
    sizeBytes: row.size_bytes,
    checksumSha256: row.checksum_sha256,
    storageName: row.storage_name,
    createdAt: row.created_at,
  };
}

export function createAttachmentRepository(db: Kysely<Database>): AttachmentRepository {
  return {
    async insert(attachment) {
      await db
        .insertInto("attachments")
        .values({
          id: attachment.id,
          service_record_id: attachment.serviceRecordId,
          original_name: attachment.originalName,
          media_type: attachment.mediaType,
          size_bytes: attachment.sizeBytes,
          checksum_sha256: attachment.checksumSha256,
          storage_name: attachment.storageName,
          created_at: attachment.createdAt,
        })
        .execute();
    },

    async setRecord(id, serviceRecordId) {
      await db.updateTable("attachments").set({ service_record_id: serviceRecordId }).where("id", "=", id).execute();
    },

    async findById(id) {
      const row = await db.selectFrom("attachments").selectAll().where("id", "=", id).executeTakeFirst();
      return row ? attachmentToDomain(row) : null;
    },

    async listByRecord(serviceRecordId) {
      const rows = await db
        .selectFrom("attachments")
        .selectAll()
        .where("service_record_id", "=", serviceRecordId)
        .orderBy("created_at", "asc")
        .orderBy("id", "asc")
        .execute();
      return rows.map(attachmentToDomain);
    },

    async listUnlinked() {
      const rows = await db
        .selectFrom("attachments")
        .selectAll()
        .where("service_record_id", "is", null)
        .orderBy("created_at", "asc")
        .execute();
      return rows.map(attachmentToDomain);
    },

    async delete(id) {
      await db.deleteFrom("attachments").where("id", "=", id).execute();
    },
  };
}
