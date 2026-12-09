// Kysely table types for the whole schema. Each migration that adds a table adds its type here.

export interface AppMetaTable {
  key: string;
  value: string;
}

export interface SettingsTable {
  key: string;
  /** The changed value as text; the settings service parses and validates it. */
  value: string;
  updated_at: string;
}

export interface VehiclesTable {
  id: string;
  name: string;
  make: string;
  model: string;
  year: number;
  powertrain: "EV";
  distance_unit: "km" | "mi";
  vin: string | null;
  rated_capacity_wh: number | null;
  status: "active" | "sold" | "retired";
  status_date: string | null;
  created_at: string;
  updated_at: string;
}

export interface OdometerReadingsTable {
  id: string;
  vehicle_id: string;
  recorded_at: string;
  value: number;
  soc_percent: number | null;
  origin: "manual" | "charging_session" | "service" | "vehicle_status";
  origin_id: string | null;
  confirmed_despite_warning: number;
  created_at: string;
  updated_at: string;
}

export interface ChargingSourcesTable {
  id: string;
  name: string;
  name_key: string;
  category: "home" | "public";
  default_type: "AC" | "DC" | null;
  created_at: string;
  updated_at: string;
}

export interface ChargingSessionsTable {
  id: string;
  vehicle_id: string;
  started_at: string;
  duration_minutes: number;
  charger_energy_wh: number;
  battery_energy_wh: number;
  battery_energy_basis: "measured" | "from_battery_level";
  category: "home" | "public";
  charging_type: "AC" | "DC";
  source_id: string | null;
  cost_minor: number | null;
  currency: string | null;
  peak_power_w: number | null;
  start_soc_percent: number | null;
  end_soc_percent: number | null;
  temperature_c: number | null;
  confirmed_despite_warning: number;
  created_at: string;
  updated_at: string;
}

export interface WorkTypesTable {
  id: string;
  name: string;
  name_key: string;
  created_at: string;
}

export interface ServiceRecordsTable {
  id: string;
  vehicle_id: string;
  serviced_on: string;
  provider: string;
  job_number: string | null;
  service_advisor: string | null;
  technician: string | null;
  report_vin: string | null;
  soc_percent: number | null;
  notes: string | null;
  cost_minor: number | null;
  currency: string | null;
  confirmed_despite_warning: number;
  created_at: string;
  updated_at: string;
}

export interface ServiceRecordWorkTypesTable {
  service_record_id: string;
  work_type_id: string;
  next_due_odometer: number | null;
  next_due_date: string | null;
}

export interface AttachmentsTable {
  id: string;
  service_record_id: string | null;
  original_name: string;
  media_type: string;
  size_bytes: number;
  checksum_sha256: string;
  storage_name: string;
  created_at: string;
}

export interface ServiceKeyValuesTable {
  id: string;
  service_record_id: string;
  position: number;
  key: string;
  key_key: string;
  value_text: string;
  value_number: number | null;
  unit: string | null;
  group_label: string | null;
  phase: "before" | "after" | null;
  attachment_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface ServiceKeyValueChangesTable {
  id: string;
  key_value_id: string;
  changed_at: string;
  previous_value_text: string;
  previous_unit: string | null;
  new_value_text: string;
  new_unit: string | null;
}

export interface MetricsTable {
  id: string;
  name: string;
  name_key: string;
  unit: string;
  kind: "measured" | "derived";
  x_axis: "odometer" | "time";
  lower_limit: number | null;
  upper_limit: number | null;
  builtin: number;
  derived_key: string | null;
  created_at: string;
  updated_at: string;
}

export interface MetricAliasesTable {
  alias_key: string;
  metric_id: string;
}

export interface MeasurementsTable {
  id: string;
  vehicle_id: string;
  metric_id: string;
  observed_at: string;
  value: number;
  unit: string;
  value_text: string | null;
  odometer: number | null;
  service_record_id: string | null;
  key_value_id: string | null;
  source: string | null;
  method: string | null;
  phase: "before" | "after" | null;
  group_label: string | null;
  rest_state: "at_rest" | "not_at_rest" | null;
  soc_percent: number | null;
  temperature_c: number | null;
  created_at: string;
  updated_at: string;
}

export interface MeasurementChangesTable {
  id: string;
  measurement_id: string;
  changed_at: string;
  previous_value: number;
  new_value: number;
}

export interface AgentAccessTable {
  /** Always "agent": there is one agent identity. */
  id: string;
  /** SHA-256 of the token; the token itself is never stored. */
  token_hash: string;
  access_level: "read_only" | "write" | "full";
  created_at: string;
}

export interface AgentAuditTable {
  id: string;
  at: string;
  tool: string;
  action: "create" | "correct" | "delete" | "attach";
  entity_type: string;
  entity_id: string;
  vehicle_id: string | null;
  previous_json: string | null;
  new_json: string | null;
}

export interface Database {
  agent_access: AgentAccessTable;
  agent_audit: AgentAuditTable;
  app_meta: AppMetaTable;
  settings: SettingsTable;
  vehicles: VehiclesTable;
  odometer_readings: OdometerReadingsTable;
  charging_sources: ChargingSourcesTable;
  charging_sessions: ChargingSessionsTable;
  work_types: WorkTypesTable;
  service_records: ServiceRecordsTable;
  service_record_work_types: ServiceRecordWorkTypesTable;
  attachments: AttachmentsTable;
  service_key_values: ServiceKeyValuesTable;
  service_key_value_changes: ServiceKeyValueChangesTable;
  metrics: MetricsTable;
  metric_aliases: MetricAliasesTable;
  measurements: MeasurementsTable;
  measurement_changes: MeasurementChangesTable;
}
