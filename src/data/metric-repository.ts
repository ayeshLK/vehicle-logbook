import type { Kysely, Selectable } from "kysely";
import type {
  Measurement,
  MeasurementChange,
  MeasurementRepository,
  Metric,
  MetricRepository,
} from "../core/ports.js";
import type { Database, MeasurementsTable, MetricsTable } from "./schema.js";

// ---- metrics --------------------------------------------------------------------------------

function metricToDomain(row: Selectable<MetricsTable>): Metric {
  return {
    id: row.id,
    name: row.name,
    nameKey: row.name_key,
    unit: row.unit,
    kind: row.kind,
    xAxis: row.x_axis,
    lowerLimit: row.lower_limit,
    upperLimit: row.upper_limit,
    builtin: row.builtin === 1,
    derivedKey: row.derived_key,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function metricToRow(metric: Metric): Selectable<MetricsTable> {
  return {
    id: metric.id,
    name: metric.name,
    name_key: metric.nameKey,
    unit: metric.unit,
    kind: metric.kind,
    x_axis: metric.xAxis,
    lower_limit: metric.lowerLimit,
    upper_limit: metric.upperLimit,
    builtin: metric.builtin ? 1 : 0,
    derived_key: metric.derivedKey,
    created_at: metric.createdAt,
    updated_at: metric.updatedAt,
  };
}

export function createMetricRepository(db: Kysely<Database>): MetricRepository {
  return {
    async insert(metric) {
      await db.insertInto("metrics").values(metricToRow(metric)).execute();
    },

    async update(metric) {
      const { id, ...changes } = metricToRow(metric);
      await db.updateTable("metrics").set(changes).where("id", "=", id).execute();
    },

    async findById(id) {
      const row = await db.selectFrom("metrics").selectAll().where("id", "=", id).executeTakeFirst();
      return row ? metricToDomain(row) : null;
    },

    async findByNameKey(nameKey) {
      const row = await db.selectFrom("metrics").selectAll().where("name_key", "=", nameKey).executeTakeFirst();
      return row ? metricToDomain(row) : null;
    },

    async findByKey(key) {
      const byName = await db.selectFrom("metrics").selectAll().where("name_key", "=", key).executeTakeFirst();
      if (byName) return metricToDomain(byName);
      const byAlias = await db
        .selectFrom("metric_aliases as a")
        .innerJoin("metrics as m", "m.id", "a.metric_id")
        .selectAll("m")
        .where("a.alias_key", "=", key)
        .executeTakeFirst();
      return byAlias ? metricToDomain(byAlias) : null;
    },

    async list() {
      const rows = await db.selectFrom("metrics").selectAll().orderBy("name_key", "asc").execute();
      return rows.map(metricToDomain);
    },

    async addAlias(metricId, aliasKey) {
      await db.insertInto("metric_aliases").values({ alias_key: aliasKey, metric_id: metricId }).execute();
    },

    async aliasesOf(metricId) {
      const rows = await db
        .selectFrom("metric_aliases")
        .select("alias_key")
        .where("metric_id", "=", metricId)
        .orderBy("alias_key", "asc")
        .execute();
      return rows.map((r) => r.alias_key);
    },

    async keyTaken(key) {
      const name = await db.selectFrom("metrics").select("id").where("name_key", "=", key).executeTakeFirst();
      if (name) return true;
      const alias = await db.selectFrom("metric_aliases").select("metric_id").where("alias_key", "=", key).executeTakeFirst();
      return alias !== undefined;
    },
  };
}

// ---- measurements ---------------------------------------------------------------------------

function measurementToDomain(row: Selectable<MeasurementsTable>): Measurement {
  return {
    id: row.id,
    vehicleId: row.vehicle_id,
    metricId: row.metric_id,
    observedAt: row.observed_at,
    value: row.value,
    unit: row.unit,
    valueText: row.value_text,
    odometer: row.odometer,
    serviceRecordId: row.service_record_id,
    keyValueId: row.key_value_id,
    source: row.source,
    method: row.method,
    phase: row.phase,
    groupLabel: row.group_label,
    restState: row.rest_state,
    socPercent: row.soc_percent,
    temperatureC: row.temperature_c,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function measurementToRow(m: Measurement): Selectable<MeasurementsTable> {
  return {
    id: m.id,
    vehicle_id: m.vehicleId,
    metric_id: m.metricId,
    observed_at: m.observedAt,
    value: m.value,
    unit: m.unit,
    value_text: m.valueText,
    odometer: m.odometer,
    service_record_id: m.serviceRecordId,
    key_value_id: m.keyValueId,
    source: m.source,
    method: m.method,
    phase: m.phase,
    group_label: m.groupLabel,
    rest_state: m.restState,
    soc_percent: m.socPercent,
    temperature_c: m.temperatureC,
    created_at: m.createdAt,
    updated_at: m.updatedAt,
  };
}

export function createMeasurementRepository(db: Kysely<Database>): MeasurementRepository {
  return {
    async insert(measurement) {
      await db.insertInto("measurements").values(measurementToRow(measurement)).execute();
    },

    async update(measurement) {
      const { id, ...changes } = measurementToRow(measurement);
      await db.updateTable("measurements").set(changes).where("id", "=", id).execute();
    },

    async delete(id) {
      await db.deleteFrom("measurement_changes").where("measurement_id", "=", id).execute();
      await db.deleteFrom("measurements").where("id", "=", id).execute();
    },

    async findById(id) {
      const row = await db.selectFrom("measurements").selectAll().where("id", "=", id).executeTakeFirst();
      return row ? measurementToDomain(row) : null;
    },

    async findByKeyValueId(keyValueId) {
      const row = await db
        .selectFrom("measurements")
        .selectAll()
        .where("key_value_id", "=", keyValueId)
        .executeTakeFirst();
      return row ? measurementToDomain(row) : null;
    },

    async list(vehicleId, metricId, filters = {}) {
      let query = db
        .selectFrom("measurements")
        .selectAll()
        .where("vehicle_id", "=", vehicleId)
        .where("metric_id", "=", metricId);
      if (filters.source !== undefined) query = query.where("source", "=", filters.source);
      if (filters.from !== undefined) query = query.where("observed_at", ">=", filters.from);
      if (filters.to !== undefined) query = query.where("observed_at", "<=", filters.to);
      const rows = await query.orderBy("observed_at", "asc").orderBy("created_at", "asc").orderBy("id", "asc").execute();
      return rows.map(measurementToDomain);
    },

    async count(metricId) {
      const row = await db
        .selectFrom("measurements")
        .select((eb) => eb.fn.countAll<number>().as("n"))
        .where("metric_id", "=", metricId)
        .executeTakeFirstOrThrow();
      return Number(row.n);
    },

    async deleteMirroredByRecord(serviceRecordId) {
      const ids = (
        await db
          .selectFrom("measurements")
          .select("id")
          .where("service_record_id", "=", serviceRecordId)
          .where("key_value_id", "is not", null)
          .execute()
      ).map((r) => r.id);
      if (ids.length === 0) return;
      await db.deleteFrom("measurement_changes").where("measurement_id", "in", ids).execute();
      await db.deleteFrom("measurements").where("id", "in", ids).execute();
    },

    async unlinkRecord(serviceRecordId) {
      await db.updateTable("measurements").set({ service_record_id: null }).where("service_record_id", "=", serviceRecordId).execute();
    },

    async insertChange(change: MeasurementChange) {
      await db
        .insertInto("measurement_changes")
        .values({
          id: change.id,
          measurement_id: change.measurementId,
          changed_at: change.changedAt,
          previous_value: change.previousValue,
          new_value: change.newValue,
        })
        .execute();
    },

    async changesOf(measurementId) {
      const rows = await db
        .selectFrom("measurement_changes")
        .selectAll()
        .where("measurement_id", "=", measurementId)
        .orderBy("changed_at", "asc")
        .orderBy("id", "asc")
        .execute();
      return rows.map((row) => ({
        id: row.id,
        measurementId: row.measurement_id,
        changedAt: row.changed_at,
        previousValue: row.previous_value,
        newValue: row.new_value,
      }));
    },

    async sources() {
      const rows = await db
        .selectFrom("measurements")
        .select("source")
        .distinct()
        .where("source", "is not", null)
        .orderBy("source", "asc")
        .execute();
      return rows.flatMap((r) => (r.source === null ? [] : [r.source]));
    },
  };
}
