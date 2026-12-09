// A plain spreadsheet export: one CSV file per kind of record, with readable columns (kWh, money in the major unit,
// the vehicle's name). It is for looking at the data, not for importing it back; the full export is for that.
import { sql, type Kysely } from "kysely";
import type { Database } from "../schema.js";

type Cell = string | number | null | undefined;
type Row = Record<string, unknown>;

/** A text cell that a spreadsheet could read as a formula is prefixed so it stays text. Plain numbers are left alone. */
function safeText(text: string): string {
  if (/^[=+\-@\t\r]/.test(text) && !/^[+-]?\d+(\.\d+)?$/.test(text)) return `'${text}`;
  return text;
}

function cell(value: Cell): string {
  if (value === null || value === undefined) return "";
  const text = typeof value === "number" ? String(value) : safeText(value);
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv(headers: string[], rows: Cell[][]): string {
  // The byte order mark lets Excel read names in other scripts correctly.
  return `﻿${[headers, ...rows].map((r) => r.map(cell).join(",")).join("\r\n")}\r\n`;
}

const kwh = (wh: unknown) => (wh === null || wh === undefined ? null : Number(wh) / 1000);
const money = (minor: unknown) => (minor === null || minor === undefined ? null : Number(minor) / 100);

export async function buildCsvFiles(db: Kysely<Database>): Promise<Record<string, string>> {
  const sessions = (
    await sql<Row>`
      select v.name as vehicle, v.distance_unit as unit, s.started_at, s.duration_minutes, s.charger_energy_wh, s.battery_energy_wh, s.battery_energy_basis,
             r.value as odometer, s.category, s.charging_type, src.name as source, s.cost_minor, s.currency,
             s.start_soc_percent, s.end_soc_percent, s.peak_power_w, s.temperature_c, s.id
      from charging_sessions s
      join vehicles v on v.id = s.vehicle_id
      left join charging_sources src on src.id = s.source_id
      left join odometer_readings r on r.origin = 'charging_session' and r.origin_id = s.id
      order by v.name, s.started_at`.execute(db)
  ).rows;

  const records = (
    await sql<Row>`
      select v.name as vehicle, v.distance_unit as unit, sr.serviced_on, r.value as odometer, sr.provider,
             (select group_concat(w.name, '; ') from service_record_work_types x join work_types w on w.id = x.work_type_id where x.service_record_id = sr.id) as work_types,
             (select group_concat(w.name || ': ' || coalesce('at ' || x.next_due_odometer, '') || case when x.next_due_odometer is not null and x.next_due_date is not null then ' or ' else '' end || coalesce('by ' || x.next_due_date, ''), '; ')
                from service_record_work_types x join work_types w on w.id = x.work_type_id
                where x.service_record_id = sr.id and (x.next_due_odometer is not null or x.next_due_date is not null)) as next_due,
             sr.job_number, sr.service_advisor, sr.technician, sr.report_vin, sr.soc_percent, sr.cost_minor, sr.currency, sr.notes,
             (select count(*) from attachments a where a.service_record_id = sr.id) as documents, sr.id
      from service_records sr
      join vehicles v on v.id = sr.vehicle_id
      left join odometer_readings r on r.origin = 'service' and r.origin_id = sr.id
      order by v.name, sr.serviced_on`.execute(db)
  ).rows;

  const readings = (
    await sql<Row>`
      select v.name as vehicle, v.distance_unit as unit, r.recorded_at, r.value, r.soc_percent, r.origin, r.id
      from odometer_readings r join vehicles v on v.id = r.vehicle_id
      order by v.name, r.recorded_at`.execute(db)
  ).rows;

  const measurements = (
    await sql<Row>`
      select v.name as vehicle, m.observed_at, mt.name as metric, m.value, m.unit, m.value_text, m.odometer, m.source, m.method, m.phase,
             m.group_label, m.rest_state, m.soc_percent, m.temperature_c, m.service_record_id, m.id
      from measurements m
      join vehicles v on v.id = m.vehicle_id
      join metrics mt on mt.id = m.metric_id
      order by v.name, mt.name, m.observed_at`.execute(db)
  ).rows;

  const g = (r: Row, k: string) => r[k] as Cell;
  return {
    "charging_sessions.csv": toCsv(
      ["vehicle", "started_at_utc", "duration_minutes", "charger_energy_kwh", "battery_energy_kwh", "battery_energy_basis", "odometer", "distance_unit", "category", "charging_type", "source", "cost", "currency", "start_soc_percent", "end_soc_percent", "peak_power_kw", "temperature_c", "id"],
      sessions.map((r) => [g(r, "vehicle"), g(r, "started_at"), g(r, "duration_minutes"), kwh(r["charger_energy_wh"]), kwh(r["battery_energy_wh"]), g(r, "battery_energy_basis"), g(r, "odometer"), g(r, "unit"), g(r, "category"), g(r, "charging_type"), g(r, "source"), money(r["cost_minor"]), g(r, "currency"), g(r, "start_soc_percent"), g(r, "end_soc_percent"), kwh(r["peak_power_w"]), g(r, "temperature_c"), g(r, "id")]),
    ),
    "service_records.csv": toCsv(
      ["vehicle", "date", "odometer", "distance_unit", "provider", "work_types", "next_due", "job_number", "service_advisor", "technician", "vin_on_report", "soc_percent", "cost", "currency", "notes", "documents", "id"],
      records.map((r) => [g(r, "vehicle"), g(r, "serviced_on"), g(r, "odometer"), g(r, "unit"), g(r, "provider"), g(r, "work_types"), g(r, "next_due"), g(r, "job_number"), g(r, "service_advisor"), g(r, "technician"), g(r, "report_vin"), g(r, "soc_percent"), money(r["cost_minor"]), g(r, "currency"), g(r, "notes"), g(r, "documents"), g(r, "id")]),
    ),
    "odometer_readings.csv": toCsv(
      ["vehicle", "recorded_at_utc", "odometer", "distance_unit", "soc_percent", "origin", "id"],
      readings.map((r) => [g(r, "vehicle"), g(r, "recorded_at"), g(r, "value"), g(r, "unit"), g(r, "soc_percent"), g(r, "origin"), g(r, "id")]),
    ),
    "measurements.csv": toCsv(
      ["vehicle", "observed_at_utc", "metric", "value", "unit", "value_as_entered", "odometer", "source", "method", "phase", "group", "car_state", "soc_percent", "temperature_c", "service_record_id", "id"],
      measurements.map((r) => [g(r, "vehicle"), g(r, "observed_at"), g(r, "metric"), g(r, "value"), g(r, "unit"), g(r, "value_text"), g(r, "odometer"), g(r, "source"), g(r, "method"), g(r, "phase"), g(r, "group_label"), g(r, "rest_state"), g(r, "soc_percent"), g(r, "temperature_c"), g(r, "service_record_id"), g(r, "id")]),
    ),
  };
}
