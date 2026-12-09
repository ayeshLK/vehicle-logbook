import type { Kysely, Selectable } from "kysely";
import type {
  ChargingSession,
  ChargingSessionFilters,
  ChargingSessionRepository,
  ChargingSource,
  ChargingSourceRepository,
  StoredChargingSession,
} from "../core/ports.js";
import type { ChargingSessionsTable, ChargingSourcesTable, Database } from "./schema.js";

function sourceToDomain(row: Selectable<ChargingSourcesTable>): ChargingSource {
  return {
    id: row.id,
    name: row.name,
    nameKey: row.name_key,
    category: row.category,
    defaultType: row.default_type,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function sourceToRow(source: ChargingSource): Selectable<ChargingSourcesTable> {
  return {
    id: source.id,
    name: source.name,
    name_key: source.nameKey,
    category: source.category,
    default_type: source.defaultType,
    created_at: source.createdAt,
    updated_at: source.updatedAt,
  };
}

export function createChargingSourceRepository(db: Kysely<Database>): ChargingSourceRepository {
  return {
    async insert(source) {
      await db.insertInto("charging_sources").values(sourceToRow(source)).execute();
    },
    async update(source) {
      const { id, ...changes } = sourceToRow(source);
      await db.updateTable("charging_sources").set(changes).where("id", "=", id).execute();
    },
    async findById(id) {
      const row = await db.selectFrom("charging_sources").selectAll().where("id", "=", id).executeTakeFirst();
      return row ? sourceToDomain(row) : null;
    },
    async findByNameKey(nameKey) {
      const row = await db
        .selectFrom("charging_sources")
        .selectAll()
        .where("name_key", "=", nameKey)
        .executeTakeFirst();
      return row ? sourceToDomain(row) : null;
    },
    async list() {
      const rows = await db.selectFrom("charging_sources").selectAll().orderBy("name_key", "asc").execute();
      return rows.map(sourceToDomain);
    },
  };
}

function sessionToRow(session: StoredChargingSession): Selectable<ChargingSessionsTable> {
  return {
    id: session.id,
    vehicle_id: session.vehicleId,
    started_at: session.startedAt,
    duration_minutes: session.durationMinutes,
    charger_energy_wh: session.chargerEnergyWh,
    battery_energy_wh: session.batteryEnergyWh,
    battery_energy_basis: session.batteryEnergyBasis,
    category: session.category,
    charging_type: session.chargingType,
    source_id: session.sourceId,
    cost_minor: session.costMinor,
    currency: session.currency,
    peak_power_w: session.peakPowerW,
    start_soc_percent: session.startSocPercent,
    end_soc_percent: session.endSocPercent,
    temperature_c: session.temperatureC,
    confirmed_despite_warning: session.confirmedDespiteWarning ? 1 : 0,
    created_at: session.createdAt,
    updated_at: session.updatedAt,
  };
}

/** A session joined with its owned odometer reading and its source's name. */
function sessionQuery(db: Kysely<Database>) {
  return db
    .selectFrom("charging_sessions as s")
    .leftJoin("odometer_readings as r", (join) =>
      join.onRef("r.origin_id", "=", "s.id").on("r.origin", "=", "charging_session"),
    )
    .leftJoin("charging_sources as src", "src.id", "s.source_id")
    .selectAll("s")
    .select(["r.value as odometer", "src.name as source_name"]);
}

type SessionRow = Awaited<ReturnType<ReturnType<typeof sessionQuery>["execute"]>>[number];

function sessionToDomain(row: SessionRow): ChargingSession {
  if (row.odometer === null) {
    throw new Error(`Charging session ${row.id} has no odometer reading; the history is inconsistent.`);
  }
  return {
    id: row.id,
    vehicleId: row.vehicle_id,
    startedAt: row.started_at,
    durationMinutes: row.duration_minutes,
    chargerEnergyWh: row.charger_energy_wh,
    batteryEnergyWh: row.battery_energy_wh,
    batteryEnergyBasis: row.battery_energy_basis,
    odometer: row.odometer,
    category: row.category,
    chargingType: row.charging_type,
    sourceId: row.source_id,
    sourceName: row.source_name,
    costMinor: row.cost_minor,
    currency: row.currency,
    peakPowerW: row.peak_power_w,
    startSocPercent: row.start_soc_percent,
    endSocPercent: row.end_soc_percent,
    temperatureC: row.temperature_c,
    confirmedDespiteWarning: row.confirmed_despite_warning === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function createChargingSessionRepository(db: Kysely<Database>): ChargingSessionRepository {
  return {
    async insert(session) {
      await db.insertInto("charging_sessions").values(sessionToRow(session)).execute();
    },

    async update(session) {
      const { id, ...changes } = sessionToRow(session);
      await db.updateTable("charging_sessions").set(changes).where("id", "=", id).execute();
    },

    async delete(id) {
      await db.deleteFrom("charging_sessions").where("id", "=", id).execute();
    },

    async findById(id) {
      const row = await sessionQuery(db).where("s.id", "=", id).executeTakeFirst();
      return row ? sessionToDomain(row) : null;
    },

    async list(vehicleId, filters: ChargingSessionFilters = {}) {
      let query = sessionQuery(db).where("s.vehicle_id", "=", vehicleId);
      if (filters.from !== undefined) query = query.where("s.started_at", ">=", filters.from);
      if (filters.to !== undefined) query = query.where("s.started_at", "<=", filters.to);
      if (filters.sourceId !== undefined) query = query.where("s.source_id", "=", filters.sourceId);
      if (filters.category !== undefined) query = query.where("s.category", "=", filters.category);
      if (filters.chargingType !== undefined) query = query.where("s.charging_type", "=", filters.chargingType);
      const rows = await query.orderBy("s.started_at", "desc").orderBy("s.created_at", "desc").execute();
      return rows.map(sessionToDomain);
    },

    async startedBetween(vehicleId, from, to, excludeId) {
      let query = sessionQuery(db)
        .where("s.vehicle_id", "=", vehicleId)
        .where("s.started_at", ">=", from)
        .where("s.started_at", "<=", to);
      if (excludeId !== undefined) query = query.where("s.id", "<>", excludeId);
      const rows = await query.execute();
      return rows.map(sessionToDomain);
    },
  };
}
