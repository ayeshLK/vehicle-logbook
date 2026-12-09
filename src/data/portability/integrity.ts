// The integrity check. It looks at the database, at every attachment file, and at the links between records,
// reports every problem it finds, and changes nothing.
import { sql, type Kysely } from "kysely";
import type { AttachmentStore } from "../../core/ports.js";
import type { Database } from "../schema.js";
import { sha256 } from "./package.js";

export interface IntegrityProblem {
  kind:
    | "database"
    | "foreign_key"
    | "attachment_missing_file"
    | "attachment_altered"
    | "attachment_unowned_file"
    | "reading_owner_missing"
    | "owner_without_reading"
    | "link_to_other_records_attachment"
    | "unlinked_attachment";
  /** "error" is damage or inconsistency; "info" is worth knowing but not wrong. */
  severity: "error" | "info";
  message: string;
  table?: string;
  id?: string;
}

export interface IntegrityReport {
  checkedAt: string;
  /** True when there is no error. Informational notes do not count. */
  ok: boolean;
  problems: IntegrityProblem[];
  checked: { attachmentFiles: number; records: number };
}

type Row = Record<string, unknown>;

export async function checkIntegrity(deps: { db: Kysely<Database>; attachmentStore: AttachmentStore; now: () => string }): Promise<IntegrityReport> {
  const { db } = deps;
  const problems: IntegrityProblem[] = [];
  const error = (p: Omit<IntegrityProblem, "severity">) => problems.push({ ...p, severity: "error" });

  // The database itself and its foreign keys.
  for (const row of (await sql<Row>`pragma integrity_check`.execute(db)).rows) {
    const text = String(Object.values(row)[0]);
    if (text !== "ok") error({ kind: "database", message: `The database reports damage: ${text}` });
  }
  for (const row of (await sql<Row>`pragma foreign_key_check`.execute(db)).rows) {
    error({ kind: "foreign_key", table: String(row["table"]), id: String(row["rowid"]), message: `A record in ${String(row["table"])} refers to a missing record in ${String(row["parent"])}.` });
  }

  // Every attachment file: present, and unchanged since it was stored.
  const attachments = (await sql<Row>`select id, storage_name, original_name, size_bytes, checksum_sha256, service_record_id from attachments order by created_at`.execute(db)).rows;
  const known = new Set<string>();
  for (const a of attachments) {
    const name = String(a["storage_name"]);
    known.add(name);
    let bytes: Uint8Array | null = null;
    try {
      bytes = await deps.attachmentStore.read(name);
    } catch {
      bytes = null;
    }
    if (bytes === null) {
      error({ kind: "attachment_missing_file", table: "attachments", id: String(a["id"]), message: `The file for "${String(a["original_name"])}" is missing from disk.` });
    } else if (bytes.length !== Number(a["size_bytes"]) || sha256(bytes) !== a["checksum_sha256"]) {
      error({ kind: "attachment_altered", table: "attachments", id: String(a["id"]), message: `The file "${String(a["original_name"])}" no longer matches what was stored (it has been changed or damaged).` });
    }
    if (a["service_record_id"] === null) {
      problems.push({ kind: "unlinked_attachment", severity: "info", table: "attachments", id: String(a["id"]), message: `"${String(a["original_name"])}" is kept but no longer attached to a service record.` });
    }
  }
  for (const name of await deps.attachmentStore.list()) {
    if (!known.has(name)) error({ kind: "attachment_unowned_file", message: `The file ${name} is on disk but no attachment record refers to it.` });
  }

  // Odometer readings that belong to a charge or a visit, and the other way round.
  const brokenReadings = (
    await sql<Row>`
      select r.id as id, r.origin as origin, r.origin_id as origin_id from odometer_readings r
      where (r.origin = 'charging_session' and not exists (select 1 from charging_sessions s where s.id = r.origin_id))
         or (r.origin = 'service' and not exists (select 1 from service_records v where v.id = r.origin_id))`.execute(db)
  ).rows;
  for (const r of brokenReadings) {
    error({ kind: "reading_owner_missing", table: "odometer_readings", id: String(r["id"]), message: `Odometer reading ${String(r["id"])} belongs to a ${String(r["origin"]).replace("_", " ")} (${String(r["origin_id"])}) that does not exist.` });
  }
  const orphanSessions = (await sql<Row>`select id from charging_sessions s where not exists (select 1 from odometer_readings r where r.origin = 'charging_session' and r.origin_id = s.id)`.execute(db)).rows;
  for (const r of orphanSessions) error({ kind: "owner_without_reading", table: "charging_sessions", id: String(r["id"]), message: `Charging session ${String(r["id"])} has no odometer reading.` });
  const orphanRecords = (await sql<Row>`select id from service_records v where not exists (select 1 from odometer_readings r where r.origin = 'service' and r.origin_id = v.id)`.execute(db)).rows;
  for (const r of orphanRecords) error({ kind: "owner_without_reading", table: "service_records", id: String(r["id"]), message: `Service record ${String(r["id"])} has no odometer reading.` });

  // A detail may only link to a document of its own record.
  const crossLinks = (
    await sql<Row>`
      select k.id as id from service_key_values k join attachments a on a.id = k.attachment_id
      where a.service_record_id is null or a.service_record_id <> k.service_record_id`.execute(db)
  ).rows;
  for (const r of crossLinks) error({ kind: "link_to_other_records_attachment", table: "service_key_values", id: String(r["id"]), message: `Service detail ${String(r["id"])} links to a document that belongs to another record.` });

  const records = Number((await sql<Row>`select (select count(*) from vehicles) + (select count(*) from charging_sessions) + (select count(*) from service_records) + (select count(*) from odometer_readings) + (select count(*) from measurements) as n`.execute(db)).rows[0]?.["n"]);
  return { checkedAt: deps.now(), ok: !problems.some((p) => p.severity === "error"), problems, checked: { attachmentFiles: attachments.length, records } };
}
