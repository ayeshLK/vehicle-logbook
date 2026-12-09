import type { Kysely, Selectable } from "kysely";
import type { OdometerReading, OdometerRepository } from "../core/ports.js";
import type { Database, OdometerReadingsTable } from "./schema.js";

function toDomain(row: Selectable<OdometerReadingsTable>): OdometerReading {
  return {
    id: row.id,
    vehicleId: row.vehicle_id,
    recordedAt: row.recorded_at,
    value: row.value,
    socPercent: row.soc_percent,
    origin: row.origin,
    originId: row.origin_id,
    confirmedDespiteWarning: row.confirmed_despite_warning === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toRow(reading: OdometerReading): Selectable<OdometerReadingsTable> {
  return {
    id: reading.id,
    vehicle_id: reading.vehicleId,
    recorded_at: reading.recordedAt,
    value: reading.value,
    soc_percent: reading.socPercent,
    origin: reading.origin,
    origin_id: reading.originId,
    confirmed_despite_warning: reading.confirmedDespiteWarning ? 1 : 0,
    created_at: reading.createdAt,
    updated_at: reading.updatedAt,
  };
}

export function createOdometerRepository(db: Kysely<Database>): OdometerRepository {
  return {
    async insert(reading) {
      await db.insertInto("odometer_readings").values(toRow(reading)).execute();
    },

    async update(reading) {
      const { id, ...changes } = toRow(reading);
      await db.updateTable("odometer_readings").set(changes).where("id", "=", id).execute();
    },

    async delete(id) {
      await db.deleteFrom("odometer_readings").where("id", "=", id).execute();
    },

    async findById(id) {
      const row = await db.selectFrom("odometer_readings").selectAll().where("id", "=", id).executeTakeFirst();
      return row ? toDomain(row) : null;
    },

    async findByOrigin(origin, originId) {
      const row = await db
        .selectFrom("odometer_readings")
        .selectAll()
        .where("origin", "=", origin)
        .where("origin_id", "=", originId)
        .executeTakeFirst();
      return row ? toDomain(row) : null;
    },

    async listByVehicle(vehicleId) {
      const rows = await db
        .selectFrom("odometer_readings")
        .selectAll()
        .where("vehicle_id", "=", vehicleId)
        .orderBy("recorded_at", "asc")
        .orderBy("created_at", "asc")
        .execute();
      return rows.map(toDomain);
    },

    async neighbours(vehicleId, recordedAt, excludeId) {
      // Timestamps are stored as UTC ISO text in one fixed format, so text order is time order.
      const base = () => {
        let q = db.selectFrom("odometer_readings").selectAll().where("vehicle_id", "=", vehicleId);
        if (excludeId !== undefined) q = q.where("id", "<>", excludeId);
        return q;
      };
      const before = await base()
        .where("recorded_at", "<=", recordedAt)
        .orderBy("recorded_at", "desc")
        .orderBy("created_at", "desc")
        .limit(1)
        .executeTakeFirst();
      const after = await base()
        .where("recorded_at", ">", recordedAt)
        .orderBy("recorded_at", "asc")
        .orderBy("created_at", "asc")
        .limit(1)
        .executeTakeFirst();
      return { before: before ? toDomain(before) : null, after: after ? toDomain(after) : null };
    },

    async count(vehicleId) {
      const row = await db
        .selectFrom("odometer_readings")
        .select((eb) => eb.fn.countAll<number>().as("n"))
        .where("vehicle_id", "=", vehicleId)
        .executeTakeFirstOrThrow();
      return Number(row.n);
    },

    async latest(vehicleId) {
      const row = await db
        .selectFrom("odometer_readings")
        .selectAll()
        .where("vehicle_id", "=", vehicleId)
        .orderBy("recorded_at", "desc")
        .orderBy("created_at", "desc")
        .limit(1)
        .executeTakeFirst();
      return row ? toDomain(row) : null;
    },
  };
}
