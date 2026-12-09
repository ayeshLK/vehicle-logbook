// Permanent deletion of a vehicle and everything that belongs to it, including its attachment files.
import { sql, type Kysely } from "kysely";
import { NotFoundError, ValidationError } from "../../core/errors.js";
import type { AttachmentStore } from "../../core/ports.js";
import type { Database } from "../schema.js";

export interface DeletedVehicleSummary {
  vehicle: string;
  removed: Record<string, number>;
  attachmentFiles: number;
}

type Row = Record<string, unknown>;

/**
 * The owner must type the vehicle's name exactly. Shared things (work types, charging sources, metrics, settings) stay,
 * because other vehicles use them. Files are removed after the records, so a failure never leaves a record pointing
 * at a missing file.
 */
export async function deleteVehiclePermanently(
  deps: { db: Kysely<Database>; attachmentStore: AttachmentStore },
  vehicleId: string,
  confirmName: string,
): Promise<DeletedVehicleSummary> {
  const vehicle = (await sql<Row>`select id, name from vehicles where id = ${vehicleId}`.execute(deps.db)).rows[0];
  if (!vehicle) throw new NotFoundError("Vehicle", vehicleId);
  if (confirmName !== String(vehicle["name"])) {
    throw new ValidationError([{ field: "confirmName", message: `type the vehicle's name exactly (${String(vehicle["name"])}) to confirm` }]);
  }

  const files = (await sql<Row>`select storage_name from attachments where service_record_id in (select id from service_records where vehicle_id = ${vehicleId})`.execute(deps.db)).rows.map((r) => String(r["storage_name"]));
  const removed: Record<string, number> = {};

  await deps.db.transaction().execute(async (trx) => {
    // Children before parents.
    const steps: Array<[string, ReturnType<typeof sql>]> = [
      ["measurement_changes", sql`delete from measurement_changes where measurement_id in (select id from measurements where vehicle_id = ${vehicleId})`],
      ["measurements", sql`delete from measurements where vehicle_id = ${vehicleId}`],
      ["service_key_value_changes", sql`delete from service_key_value_changes where key_value_id in (select id from service_key_values where service_record_id in (select id from service_records where vehicle_id = ${vehicleId}))`],
      ["service_key_values", sql`delete from service_key_values where service_record_id in (select id from service_records where vehicle_id = ${vehicleId})`],
      ["attachments", sql`delete from attachments where service_record_id in (select id from service_records where vehicle_id = ${vehicleId})`],
      ["service_record_work_types", sql`delete from service_record_work_types where service_record_id in (select id from service_records where vehicle_id = ${vehicleId})`],
      ["service_records", sql`delete from service_records where vehicle_id = ${vehicleId}`],
      ["charging_sessions", sql`delete from charging_sessions where vehicle_id = ${vehicleId}`],
      ["odometer_readings", sql`delete from odometer_readings where vehicle_id = ${vehicleId}`],
      ["agent_audit", sql`delete from agent_audit where vehicle_id = ${vehicleId}`],
      ["vehicles", sql`delete from vehicles where id = ${vehicleId}`],
    ];
    for (const [table, statement] of steps) {
      const result = await statement.execute(trx);
      removed[table] = Number(result.numAffectedRows ?? 0);
    }
  });

  for (const name of files) await deps.attachmentStore.delete(name);
  return { vehicle: String(vehicle["name"]), removed, attachmentFiles: files.length };
}
