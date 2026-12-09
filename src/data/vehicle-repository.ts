import type { Kysely, Selectable } from "kysely";
import type { Vehicle, VehicleRepository } from "../core/ports.js";
import type { Database, VehiclesTable } from "./schema.js";

function toDomain(row: Selectable<VehiclesTable>): Vehicle {
  return {
    id: row.id,
    name: row.name,
    make: row.make,
    model: row.model,
    year: row.year,
    powertrain: row.powertrain,
    distanceUnit: row.distance_unit,
    vin: row.vin,
    ratedCapacityWh: row.rated_capacity_wh,
    status: row.status,
    statusDate: row.status_date,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toRow(vehicle: Vehicle): Selectable<VehiclesTable> {
  return {
    id: vehicle.id,
    name: vehicle.name,
    make: vehicle.make,
    model: vehicle.model,
    year: vehicle.year,
    powertrain: vehicle.powertrain,
    distance_unit: vehicle.distanceUnit,
    vin: vehicle.vin,
    rated_capacity_wh: vehicle.ratedCapacityWh,
    status: vehicle.status,
    status_date: vehicle.statusDate,
    created_at: vehicle.createdAt,
    updated_at: vehicle.updatedAt,
  };
}

export function createVehicleRepository(db: Kysely<Database>): VehicleRepository {
  return {
    async insert(vehicle) {
      await db.insertInto("vehicles").values(toRow(vehicle)).execute();
    },

    async update(vehicle) {
      const { id, ...changes } = toRow(vehicle);
      await db.updateTable("vehicles").set(changes).where("id", "=", id).execute();
    },

    async findById(id) {
      const row = await db.selectFrom("vehicles").selectAll().where("id", "=", id).executeTakeFirst();
      return row ? toDomain(row) : null;
    },

    async list() {
      const rows = await db.selectFrom("vehicles").selectAll().execute();
      return rows.map(toDomain);
    },
  };
}
