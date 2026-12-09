import { sql, type Kysely } from "kysely";
import type { Migration, MigrationProvider } from "kysely/migration";
import { createStrictTable } from "../sqlite-ddl.js";

/**
 * Versioned migrations, applied in name order. Schema changes happen only here
 * (spec: data-portability, "Portable schema evolution"). Names are never edited
 * or reordered once released; add a new migration instead.
 */
const migrations: Record<string, Migration> = {
  "0001_app_meta": {
    async up(db: Kysely<unknown>) {
      // Holds application-level facts (for example when the database was created).
      await createStrictTable(db, "app_meta", "key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL");
    },
    async down(db: Kysely<unknown>) {
      await db.schema.dropTable("app_meta").execute();
    },
  },
  "0002_settings": {
    async up(db: Kysely<unknown>) {
      // Only values the owner changed are stored; everything else uses the documented default.
      await createStrictTable(
        db,
        "settings",
        "key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL, updated_at TEXT NOT NULL",
      );
    },
    async down(db: Kysely<unknown>) {
      await db.schema.dropTable("settings").execute();
    },
  },
  "0003_vehicles_and_odometer": {
    async up(db: Kysely<unknown>) {
      await createStrictTable(
        db,
        "vehicles",
        `id TEXT PRIMARY KEY NOT NULL,
         name TEXT NOT NULL,
         make TEXT NOT NULL,
         model TEXT NOT NULL,
         year INTEGER NOT NULL CHECK (year BETWEEN 1900 AND 2100),
         powertrain TEXT NOT NULL CHECK (powertrain IN ('EV')),
         distance_unit TEXT NOT NULL CHECK (distance_unit IN ('km', 'mi')),
         vin TEXT,
         rated_capacity_wh INTEGER CHECK (rated_capacity_wh > 0),
         status TEXT NOT NULL CHECK (status IN ('active', 'sold', 'retired')),
         status_date TEXT,
         created_at TEXT NOT NULL,
         updated_at TEXT NOT NULL,
         CHECK ((status = 'active' AND status_date IS NULL) OR (status <> 'active' AND status_date IS NOT NULL))`,
      );

      await createStrictTable(
        db,
        "odometer_readings",
        `id TEXT PRIMARY KEY NOT NULL,
         vehicle_id TEXT NOT NULL REFERENCES vehicles (id),
         recorded_at TEXT NOT NULL,
         value INTEGER NOT NULL CHECK (value >= 0),
         soc_percent INTEGER CHECK (soc_percent BETWEEN 0 AND 100),
         origin TEXT NOT NULL CHECK (origin IN ('manual', 'charging_session', 'service', 'vehicle_status')),
         origin_id TEXT,
         confirmed_despite_warning INTEGER NOT NULL CHECK (confirmed_despite_warning IN (0, 1)),
         created_at TEXT NOT NULL,
         updated_at TEXT NOT NULL,
         CHECK ((origin = 'manual' AND origin_id IS NULL) OR (origin <> 'manual' AND origin_id IS NOT NULL))`,
      );

      await sql`CREATE INDEX odometer_readings_vehicle_time ON odometer_readings (vehicle_id, recorded_at)`.execute(db);
      // One reading per owning record: editing the owner updates the reading, never adds a second.
      await sql`CREATE UNIQUE INDEX odometer_readings_origin ON odometer_readings (origin, origin_id) WHERE origin_id IS NOT NULL`.execute(
        db,
      );
    },
    async down(db: Kysely<unknown>) {
      await db.schema.dropTable("odometer_readings").execute();
      await db.schema.dropTable("vehicles").execute();
    },
  },
  "0004_charging": {
    async up(db: Kysely<unknown>) {
      await createStrictTable(
        db,
        "charging_sources",
        `id TEXT PRIMARY KEY NOT NULL,
         name TEXT NOT NULL,
         name_key TEXT NOT NULL UNIQUE,
         category TEXT NOT NULL CHECK (category IN ('home', 'public')),
         default_type TEXT CHECK (default_type IN ('AC', 'DC')),
         created_at TEXT NOT NULL,
         updated_at TEXT NOT NULL`,
      );

      await createStrictTable(
        db,
        "charging_sessions",
        `id TEXT PRIMARY KEY NOT NULL,
         vehicle_id TEXT NOT NULL REFERENCES vehicles (id),
         started_at TEXT NOT NULL,
         duration_minutes INTEGER NOT NULL CHECK (duration_minutes > 0),
         charger_energy_wh INTEGER NOT NULL CHECK (charger_energy_wh >= 0),
         battery_energy_wh INTEGER NOT NULL CHECK (battery_energy_wh >= 0),
         category TEXT NOT NULL CHECK (category IN ('home', 'public')),
         charging_type TEXT NOT NULL CHECK (charging_type IN ('AC', 'DC')),
         source_id TEXT REFERENCES charging_sources (id),
         cost_minor INTEGER CHECK (cost_minor >= 0),
         currency TEXT,
         peak_power_w INTEGER CHECK (peak_power_w > 0),
         start_soc_percent INTEGER CHECK (start_soc_percent BETWEEN 0 AND 100),
         end_soc_percent INTEGER CHECK (end_soc_percent BETWEEN 0 AND 100),
         temperature_c REAL,
         confirmed_despite_warning INTEGER NOT NULL CHECK (confirmed_despite_warning IN (0, 1)),
         created_at TEXT NOT NULL,
         updated_at TEXT NOT NULL,
         CHECK ((cost_minor IS NULL) = (currency IS NULL))`,
      );

      await sql`CREATE INDEX charging_sessions_vehicle_time ON charging_sessions (vehicle_id, started_at)`.execute(db);
      await sql`CREATE INDEX charging_sessions_source ON charging_sessions (source_id)`.execute(db);
    },
    async down(db: Kysely<unknown>) {
      await db.schema.dropTable("charging_sessions").execute();
      await db.schema.dropTable("charging_sources").execute();
    },
  },
  "0005_service_records": {
    async up(db: Kysely<unknown>) {
      await createStrictTable(
        db,
        "work_types",
        `id TEXT PRIMARY KEY NOT NULL,
         name TEXT NOT NULL,
         name_key TEXT NOT NULL UNIQUE,
         created_at TEXT NOT NULL`,
      );
      // The starting list. Fixed ids so an export from one installation imports cleanly into another.
      for (const [id, name] of [
        ["work-type-service", "service"],
        ["work-type-wheel-alignment", "wheel alignment"],
        ["work-type-repair", "repair"],
        ["work-type-inspection", "inspection"],
      ] as const) {
        await sql`INSERT INTO work_types (id, name, name_key, created_at) VALUES (${id}, ${name}, ${name}, '1970-01-01T00:00:00.000Z')`.execute(
          db,
        );
      }

      await createStrictTable(
        db,
        "service_records",
        `id TEXT PRIMARY KEY NOT NULL,
         vehicle_id TEXT NOT NULL REFERENCES vehicles (id),
         serviced_on TEXT NOT NULL,
         provider TEXT NOT NULL,
         job_number TEXT,
         service_advisor TEXT,
         technician TEXT,
         report_vin TEXT,
         soc_percent INTEGER CHECK (soc_percent BETWEEN 0 AND 100),
         notes TEXT,
         cost_minor INTEGER CHECK (cost_minor >= 0),
         currency TEXT,
         confirmed_despite_warning INTEGER NOT NULL CHECK (confirmed_despite_warning IN (0, 1)),
         created_at TEXT NOT NULL,
         updated_at TEXT NOT NULL,
         CHECK ((cost_minor IS NULL) = (currency IS NULL))`,
      );
      await sql`CREATE INDEX service_records_vehicle_date ON service_records (vehicle_id, serviced_on)`.execute(db);

      await createStrictTable(
        db,
        "service_record_work_types",
        `service_record_id TEXT NOT NULL REFERENCES service_records (id),
         work_type_id TEXT NOT NULL REFERENCES work_types (id),
         PRIMARY KEY (service_record_id, work_type_id)`,
      );

      await createStrictTable(
        db,
        "attachments",
        `id TEXT PRIMARY KEY NOT NULL,
         service_record_id TEXT REFERENCES service_records (id),
         original_name TEXT NOT NULL,
         media_type TEXT NOT NULL,
         size_bytes INTEGER NOT NULL CHECK (size_bytes > 0),
         checksum_sha256 TEXT NOT NULL,
         storage_name TEXT NOT NULL UNIQUE,
         created_at TEXT NOT NULL`,
      );
      await sql`CREATE INDEX attachments_record ON attachments (service_record_id)`.execute(db);

      await createStrictTable(
        db,
        "service_key_values",
        `id TEXT PRIMARY KEY NOT NULL,
         service_record_id TEXT NOT NULL REFERENCES service_records (id),
         position INTEGER NOT NULL,
         key TEXT NOT NULL,
         key_key TEXT NOT NULL,
         value_text TEXT NOT NULL,
         value_number REAL,
         unit TEXT,
         group_label TEXT,
         phase TEXT CHECK (phase IN ('before', 'after')),
         attachment_id TEXT REFERENCES attachments (id) ON DELETE SET NULL,
         created_at TEXT NOT NULL,
         updated_at TEXT NOT NULL`,
      );
      await sql`CREATE INDEX service_key_values_record ON service_key_values (service_record_id, position)`.execute(db);
      await sql`CREATE INDEX service_key_values_key ON service_key_values (key_key)`.execute(db);

      await createStrictTable(
        db,
        "service_key_value_changes",
        `id TEXT PRIMARY KEY NOT NULL,
         key_value_id TEXT NOT NULL REFERENCES service_key_values (id),
         changed_at TEXT NOT NULL,
         previous_value_text TEXT NOT NULL,
         previous_unit TEXT,
         new_value_text TEXT NOT NULL,
         new_unit TEXT`,
      );
      await sql`CREATE INDEX service_key_value_changes_kv ON service_key_value_changes (key_value_id, changed_at)`.execute(
        db,
      );
    },
    async down(db: Kysely<unknown>) {
      for (const table of [
        "service_key_value_changes",
        "service_key_values",
        "attachments",
        "service_record_work_types",
        "service_records",
        "work_types",
      ]) {
        await db.schema.dropTable(table).execute();
      }
    },
  },
  "0006_next_due": {
    async up(db: Kysely<unknown>) {
      // The garage's next-due values, held per work type on a visit. Which one is the current
      // due item for a work type is worked out from these, never stored.
      await sql`ALTER TABLE service_record_work_types ADD COLUMN next_due_odometer INTEGER CHECK (next_due_odometer >= 0)`.execute(
        db,
      );
      await sql`ALTER TABLE service_record_work_types ADD COLUMN next_due_date TEXT`.execute(db);
    },
    async down(db: Kysely<unknown>) {
      await sql`ALTER TABLE service_record_work_types DROP COLUMN next_due_date`.execute(db);
      await sql`ALTER TABLE service_record_work_types DROP COLUMN next_due_odometer`.execute(db);
    },
  },
  "0007_metrics_and_measurements": {
    async up(db: Kysely<unknown>) {
      await createStrictTable(
        db,
        "metrics",
        `id TEXT PRIMARY KEY NOT NULL,
         name TEXT NOT NULL,
         name_key TEXT NOT NULL UNIQUE,
         unit TEXT NOT NULL,
         kind TEXT NOT NULL CHECK (kind IN ('measured', 'derived')),
         x_axis TEXT NOT NULL CHECK (x_axis IN ('odometer', 'time')),
         lower_limit REAL,
         upper_limit REAL,
         builtin INTEGER NOT NULL CHECK (builtin IN (0, 1)),
         derived_key TEXT UNIQUE,
         created_at TEXT NOT NULL,
         updated_at TEXT NOT NULL,
         CHECK (lower_limit IS NULL OR upper_limit IS NULL OR lower_limit <= upper_limit),
         CHECK ((kind = 'derived') = (derived_key IS NOT NULL))`,
      );

      await createStrictTable(
        db,
        "metric_aliases",
        `alias_key TEXT PRIMARY KEY NOT NULL,
         metric_id TEXT NOT NULL REFERENCES metrics (id)`,
      );

      await createStrictTable(
        db,
        "measurements",
        `id TEXT PRIMARY KEY NOT NULL,
         vehicle_id TEXT NOT NULL REFERENCES vehicles (id),
         metric_id TEXT NOT NULL REFERENCES metrics (id),
         observed_at TEXT NOT NULL,
         value REAL NOT NULL,
         unit TEXT NOT NULL,
         value_text TEXT,
         odometer INTEGER CHECK (odometer >= 0),
         service_record_id TEXT REFERENCES service_records (id),
         key_value_id TEXT REFERENCES service_key_values (id),
         source TEXT,
         method TEXT,
         phase TEXT CHECK (phase IN ('before', 'after')),
         group_label TEXT,
         rest_state TEXT CHECK (rest_state IN ('at_rest', 'not_at_rest')),
         soc_percent INTEGER CHECK (soc_percent BETWEEN 0 AND 100),
         temperature_c REAL,
         created_at TEXT NOT NULL,
         updated_at TEXT NOT NULL`,
      );
      await sql`CREATE INDEX measurements_series ON measurements (vehicle_id, metric_id, observed_at)`.execute(db);
      await sql`CREATE INDEX measurements_record ON measurements (service_record_id)`.execute(db);
      // A key/value is mirrored by at most one measurement: editing it updates that one, never adds another.
      await sql`CREATE UNIQUE INDEX measurements_key_value ON measurements (key_value_id) WHERE key_value_id IS NOT NULL`.execute(
        db,
      );

      await createStrictTable(
        db,
        "measurement_changes",
        `id TEXT PRIMARY KEY NOT NULL,
         measurement_id TEXT NOT NULL REFERENCES measurements (id),
         changed_at TEXT NOT NULL,
         previous_value REAL NOT NULL,
         new_value REAL NOT NULL`,
      );
      await sql`CREATE INDEX measurement_changes_measurement ON measurement_changes (measurement_id, changed_at)`.execute(
        db,
      );

      // Built-in metrics. Fixed ids so an export from one installation imports cleanly into another.
      const epoch = "1970-01-01T00:00:00.000Z";
      const measured: Array<{ id: string; name: string; unit: string; axis: "odometer" | "time"; aliases: string[] }> = [
        {
          id: "metric-12v-battery-voltage",
          name: "12V battery voltage",
          unit: "V",
          axis: "time",
          aliases: ["12v voltage", "12v battery", "12 v battery voltage", "aux battery voltage", "auxiliary battery voltage"],
        },
        {
          id: "metric-hv-pack-voltage",
          name: "high-voltage pack voltage",
          unit: "V",
          axis: "time",
          aliases: [
            "hv battery voltage",
            "hv pack voltage",
            "pack voltage",
            "battery pack voltage",
            "high voltage battery voltage",
            "high-voltage battery voltage",
          ],
        },
        {
          id: "metric-cell-voltage-min",
          name: "minimum cell voltage",
          unit: "V",
          axis: "odometer",
          aliases: ["min cell voltage", "min battery cell voltage", "minimum battery cell voltage", "lowest cell voltage"],
        },
        {
          id: "metric-cell-voltage-max",
          name: "maximum cell voltage",
          unit: "V",
          axis: "odometer",
          aliases: ["max cell voltage", "max battery cell voltage", "maximum battery cell voltage", "highest cell voltage"],
        },
      ];
      for (const m of measured) {
        await sql`INSERT INTO metrics (id, name, name_key, unit, kind, x_axis, lower_limit, upper_limit, builtin, derived_key, created_at, updated_at)
                  VALUES (${m.id}, ${m.name}, ${m.name.toLowerCase()}, ${m.unit}, 'measured', ${m.axis}, NULL, NULL, 1, NULL, ${epoch}, ${epoch})`.execute(
          db,
        );
        for (const alias of m.aliases) {
          await sql`INSERT INTO metric_aliases (alias_key, metric_id) VALUES (${alias.toLowerCase()}, ${m.id})`.execute(db);
        }
      }

      // Derived metrics: computed from other records, read-only. "{distance}" becomes the vehicle's unit.
      const derived: Array<{ key: string; name: string; unit: string; axis: "odometer" | "time" }> = [
        { key: "energy_efficiency_battery", name: "energy efficiency (battery-side)", unit: "kWh/100 {distance}", axis: "odometer" },
        { key: "energy_efficiency_charger", name: "energy efficiency (charger-side)", unit: "kWh/100 {distance}", axis: "odometer" },
        { key: "battery_capacity_estimate", name: "battery capacity estimate", unit: "kWh", axis: "odometer" },
        { key: "charging_efficiency_ac", name: "charging efficiency (AC)", unit: "%", axis: "time" },
        { key: "charging_efficiency_dc", name: "charging efficiency (DC)", unit: "%", axis: "time" },
        { key: "charging_power_average_ac", name: "average charging power (AC)", unit: "kW", axis: "time" },
        { key: "charging_power_average_dc", name: "average charging power (DC)", unit: "kW", axis: "time" },
        { key: "charging_power_peak_ac", name: "peak charging power (AC)", unit: "kW", axis: "time" },
        { key: "charging_power_peak_dc", name: "peak charging power (DC)", unit: "kW", axis: "time" },
        { key: "cell_voltage_spread", name: "cell voltage spread", unit: "V", axis: "odometer" },
      ];
      for (const d of derived) {
        await sql`INSERT INTO metrics (id, name, name_key, unit, kind, x_axis, lower_limit, upper_limit, builtin, derived_key, created_at, updated_at)
                  VALUES (${`metric-${d.key.replaceAll("_", "-")}`}, ${d.name}, ${d.name.toLowerCase()}, ${d.unit}, 'derived', ${d.axis}, NULL, NULL, 1, ${d.key}, ${epoch}, ${epoch})`.execute(
          db,
        );
      }
    },
    async down(db: Kysely<unknown>) {
      for (const table of ["measurement_changes", "measurements", "metric_aliases", "metrics"]) {
        await db.schema.dropTable(table).execute();
      }
    },
  },
  "0008_agent_access": {
    async up(db: Kysely<unknown>) {
      // One row: the agent's token (as a hash) and its access level. No row means no agent can connect.
      await createStrictTable(
        db,
        "agent_access",
        `id TEXT PRIMARY KEY NOT NULL CHECK (id = 'agent'),
         token_hash TEXT NOT NULL,
         access_level TEXT NOT NULL CHECK (access_level IN ('read_only', 'write', 'full')),
         created_at TEXT NOT NULL`,
      );
      // What the agent changed: when, with which tool, and the record before and after.
      await createStrictTable(
        db,
        "agent_audit",
        `id TEXT PRIMARY KEY NOT NULL,
         at TEXT NOT NULL,
         tool TEXT NOT NULL,
         action TEXT NOT NULL CHECK (action IN ('create', 'correct', 'delete', 'attach')),
         entity_type TEXT NOT NULL,
         entity_id TEXT NOT NULL,
         vehicle_id TEXT,
         previous_json TEXT,
         new_json TEXT`,
      );
      await sql`CREATE INDEX agent_audit_at ON agent_audit (at DESC, id DESC)`.execute(db);
    },
    async down(db: Kysely<unknown>) {
      await db.schema.dropTable("agent_audit").execute();
      await db.schema.dropTable("agent_access").execute();
    },
  },
  "0009_battery_energy_basis": {
    async up(db: Kysely<unknown>) {
      // Many cars show only the battery percentage. When the energy into the battery is not known it is worked out from
      // the percentage change and the rated capacity, and the session says so. Existing sessions were all entered as measured.
      await sql`ALTER TABLE charging_sessions ADD COLUMN battery_energy_basis TEXT NOT NULL DEFAULT 'measured' CHECK (battery_energy_basis IN ('measured', 'from_battery_level'))`.execute(db);
      // A health indicator that needs only the percentages: charger energy needed per 1% of battery.
      const epoch = "1970-01-01T00:00:00.000Z";
      for (const d of [
        { key: "charger_energy_per_point_ac", name: "charger energy per 1% of battery (AC)" },
        { key: "charger_energy_per_point_dc", name: "charger energy per 1% of battery (DC)" },
      ]) {
        await sql`INSERT INTO metrics (id, name, name_key, unit, kind, x_axis, lower_limit, upper_limit, builtin, derived_key, created_at, updated_at)
                  VALUES (${`metric-${d.key.replaceAll("_", "-")}`}, ${d.name}, ${d.name.toLowerCase()}, 'kWh/%', 'derived', 'time', NULL, NULL, 1, ${d.key}, ${epoch}, ${epoch})`.execute(db);
      }
    },
    async down(db: Kysely<unknown>) {
      await sql`DELETE FROM metrics WHERE derived_key IN ('charger_energy_per_point_ac', 'charger_energy_per_point_dc')`.execute(db);
      await sql`ALTER TABLE charging_sessions DROP COLUMN battery_energy_basis`.execute(db);
    },
  },
};

export const migrationProvider: MigrationProvider = {
  async getMigrations() {
    return migrations;
  },
};

/** The newest migration name; used as the schema version in exports and backups. */
export const LATEST_SCHEMA_VERSION: string = Object.keys(migrations).sort().at(-1) ?? "";
