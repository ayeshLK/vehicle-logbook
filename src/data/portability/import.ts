// Import: validates a whole export before storing anything, reports every failing record with its reason, and then
// either rejects the lot (the default) or skips the failing records and everything that depends on them.
//
// The file is checked in a throwaway staging database that has the real schema, so every rule the database enforces
// (types, required values, allowed ranges, uniqueness) is applied exactly as it would be for live data. An export
// from an older version is read at its own schema version and then migrated forward with the real migrations.
import { sql, type Kysely } from "kysely";
import type { AttachmentStore } from "../../core/ports.js";
import { openConnection, type Connection } from "../connection.js";
import { knownMigrations, migrateTo, migrateToLatest } from "../migrate.js";
import type { Database } from "../schema.js";
import { EXPORT_FORMAT, EXPORT_FORMAT_VERSION, type ExportManifest } from "./export.js";
import { PackageError, sha256, type PackageReader } from "./package.js";
import { readSchema, rowKey, type TableInfo } from "./schema-info.js";

export type ImportMode = "reject" | "skip";

export interface ImportProblem {
  table: string;
  id: string;
  kind: "typing" | "referential" | "attachment" | "duplicate" | "other";
  reason: string;
}

export interface SkippedRecord {
  table: string;
  id: string;
  /** True when the record itself failed; false when it was skipped because something it depends on was. */
  direct: boolean;
  reason: string;
  /** For a dependent: the record whose failure caused this one to be skipped. */
  causedBy?: { table: string; id: string };
  /** For a direct failure: how many other records were skipped because of it. */
  dependentCount?: number;
}

export interface ClearedLink {
  table: string;
  id: string;
  column: string;
  attachmentId: string;
  reason: string;
}

export interface ImportReport {
  schemaVersion: string;
  /** Number of records in the file. */
  records: number;
  /** True when nothing failed validation. */
  clean: boolean;
  /** Every record that failed validation, with the reason. */
  problems: ImportProblem[];
  /** What skipping invalid records would leave out: the failures and everything that depends on them. */
  skipped: SkippedRecord[];
  /** Links that would be cleared because the attachment they point to was skipped. */
  clearedLinks: ClearedLink[];
}

export interface ImportOutcome {
  mode: ImportMode;
  stored: boolean;
  report: ImportReport;
  /** Why nothing was stored, when it was not. */
  notStoredBecause?: string;
  imported?: { records: number; attachments: number; byTable: Record<string, number> };
}

export interface ImportDeps {
  db: Kysely<Database>;
  attachmentStore: AttachmentStore;
}

type Row = Record<string, unknown>;
const nodeId = (table: string, id: string) => `${table}\u0000${id}`;
const SAFE_STORAGE_NAME = /^[A-Za-z0-9._-]+$/;

/** A SQLite error message in words the owner can act on. */
function explain(error: unknown): { kind: ImportProblem["kind"]; reason: string } {
  const message = error instanceof Error ? error.message : String(error);
  const notNull = message.match(/NOT NULL constraint failed: \w+\.(\w+)/);
  if (notNull) return { kind: "typing", reason: `${notNull[1]} is required but empty` };
  const unique = message.match(/UNIQUE constraint failed: ([\w.,\s]+)/);
  if (unique) return { kind: "duplicate", reason: `duplicate value for ${unique[1]!.replace(/\w+\./g, "")}` };
  if (/CHECK constraint failed/.test(message)) return { kind: "typing", reason: `a value is outside what is allowed (${message.replace(/^.*CHECK constraint failed:?\s*/, "").slice(0, 120)})` };
  const cannotStore = message.match(/cannot store (\w+) value in (\w+) column \w+\.(\w+)/i);
  if (cannotStore) return { kind: "typing", reason: `${cannotStore[3]} must be ${cannotStore[2]!.toLowerCase()}, not ${cannotStore[1]!.toLowerCase()}` };
  return { kind: "other", reason: message.slice(0, 200) };
}

/** Checks a value against the column's declared type, strictly: no text in a numeric column, no decimals in an integer. */
function typeProblem(table: TableInfo, row: Row): string | null {
  const known = new Set(table.columns.map((c) => c.name));
  for (const key of Object.keys(row)) if (!known.has(key)) return `unknown column ${key}`;
  for (const column of table.columns) {
    const value = row[column.name];
    if (value === null || value === undefined) {
      if (column.notNull && column.primaryKeyPosition === 0 && value === null) return `${column.name} is required but empty`;
      continue;
    }
    if (column.type === "INTEGER" && !(typeof value === "number" && Number.isInteger(value))) return `${column.name} must be a whole number, not ${typeof value === "number" ? "a decimal" : `text "${String(value).slice(0, 30)}"`}`;
    if (column.type === "REAL" && !(typeof value === "number" && Number.isFinite(value))) return `${column.name} must be a number, not ${typeof value === "string" ? `text "${value.slice(0, 30)}"` : typeof value}`;
    if (column.type === "TEXT" && typeof value !== "string") return `${column.name} must be text, not ${typeof value}`;
  }
  return null;
}

interface Analysis {
  manifest: ExportManifest;
  staging: Connection;
  schema: TableInfo[];
  report: ImportReport;
  /** Keys (nodeId) of every record to leave out when skipping. */
  skipKeys: Set<string>;
  clears: ClearedLink[];
  /** Attachment rows that will be imported, by storage name. */
  validAttachments: Array<{ storageName: string; sizeBytes: number }>;
  reader: PackageReader;
}

async function readJson<T>(reader: PackageReader, path: string): Promise<T> {
  try {
    return JSON.parse(new TextDecoder().decode(await reader.read(path))) as T;
  } catch (error) {
    if (error instanceof PackageError) throw error;
    throw new PackageError(`${path} is not valid JSON.`);
  }
}

const migrationNumber = (name: string) => Number(name.split("_")[0]);

async function analyse(reader: PackageReader, deps: ImportDeps): Promise<Analysis> {
  // ---- the package itself ----
  if (!reader.has("manifest.json")) throw new PackageError("This is not a logbook export: manifest.json is missing.");
  const manifest = await readJson<ExportManifest>(reader, "manifest.json");
  if (manifest.format !== EXPORT_FORMAT) throw new PackageError("This is not a logbook export.");
  if (typeof manifest.formatVersion !== "number" || manifest.formatVersion > EXPORT_FORMAT_VERSION) {
    throw new PackageError(`This export was made by a newer version of the logbook (export format ${String(manifest.formatVersion)}). Update the logbook first; nothing was imported.`);
  }

  const known = await knownMigrations(deps.db);
  const latest = known[known.length - 1]!;
  if (!known.includes(manifest.schemaVersion)) {
    if (migrationNumber(manifest.schemaVersion) > migrationNumber(latest)) {
      throw new PackageError(`This export was made by a newer version of the logbook (database version ${manifest.schemaVersion}, this one understands up to ${latest}). Update the logbook first; nothing was imported.`);
    }
    throw new PackageError(`This export has an unrecognised database version (${String(manifest.schemaVersion)}); nothing was imported.`);
  }

  // A damaged data file is a damaged package, not a bad record: refuse the whole thing.
  for (const [path, expected] of Object.entries(manifest.checksums ?? {})) {
    if (!path.startsWith("data/") && path !== "manifest.json") continue;
    if (!reader.has(path)) throw new PackageError(`The package is incomplete: ${path} is missing. Nothing was imported.`);
    if (sha256(await reader.read(path)) !== expected) throw new PackageError(`The package is damaged: ${path} does not match its checksum. Nothing was imported.`);
  }

  // ---- staging database at the export's own schema version ----
  const staging = openConnection({ filename: ":memory:" });
  try {
    await migrateTo(staging.db, manifest.schemaVersion);
    await sql`pragma foreign_keys = off`.execute(staging.db);
    const schema = await readSchema(staging.db);
    const byName = new Map(schema.map((t) => [t.name, t]));

    for (const name of Object.keys(manifest.tables)) {
      if (!byName.has(name)) throw new PackageError(`The export contains a table this version does not know (${name}); nothing was imported.`);
    }
    // The staging database starts with the seeded rows of its schema version; the export replaces them.
    for (const table of [...schema].reverse()) await sql`delete from ${sql.id(table.name)}`.execute(staging.db);

    // ---- load and check every record ----
    const problems: ImportProblem[] = [];
    const inFile = new Set<string>(); // every record in the file, valid or not
    const valid = new Map<string, Row[]>();
    const failed = new Map<string, ImportProblem>(); // nodeId -> its problem
    let records = 0;

    for (const table of schema) {
      const entry = manifest.tables[table.name];
      valid.set(table.name, []);
      if (!entry) continue;
      const rows = await readJson<Row[]>(reader, entry.file);
      if (!Array.isArray(rows)) throw new PackageError(`${entry.file} must contain a list of records.`);
      let position = 0;
      for (const row of rows) {
        position++;
        records++;
        const hasKey = row && typeof row === "object" && table.primaryKey.every((c) => (row as Row)[c] !== undefined && (row as Row)[c] !== null);
        const id = hasKey ? rowKey(table, row) : `record ${position}`;
        inFile.add(nodeId(table.name, id));
        const fail = (kind: ImportProblem["kind"], reason: string) => {
          const problem = { table: table.name, id, kind, reason };
          problems.push(problem);
          failed.set(nodeId(table.name, id), problem);
        };
        if (!row || typeof row !== "object" || Array.isArray(row)) {
          fail("typing", "the record is not an object");
          continue;
        }
        const wrong = typeProblem(table, row);
        if (wrong) {
          fail("typing", wrong);
          continue;
        }
        try {
          await staging.db.insertInto(table.name as never).values(row as never).execute();
          valid.get(table.name)!.push(row);
        } catch (error) {
          const { kind, reason } = explain(error);
          fail(kind, reason);
        }
      }
    }

    // ---- relationships: a record may only refer to records in the file ----
    const keysIn = (name: string) => new Set((valid.get(name) ?? []).map((r) => rowKey(byName.get(name)!, r)));
    const parents = new Map<string, Set<string>>(); // table -> ids of valid records
    for (const t of schema) parents.set(t.name, keysIn(t.name));
    const present = (table: string, id: string) => parents.get(table)?.has(id) === true || inFile.has(nodeId(table, id));

    for (const table of schema) {
      for (const row of valid.get(table.name)!) {
        for (const fk of table.foreignKeys) {
          const value = row[fk.column];
          if (value === null || value === undefined) continue;
          if (!present(fk.parentTable, String(value))) {
            const problem: ImportProblem = { table: table.name, id: rowKey(table, row), kind: "referential", reason: `${fk.column} refers to ${fk.parentTable} ${String(value)}, which is not in the file` };
            problems.push(problem);
            failed.set(nodeId(table.name, problem.id), problem);
          }
        }
      }
    }

    // Charges and visits own an odometer reading (origin/origin_id carry no foreign key, so they are checked here).
    const readingTable = byName.get("odometer_readings");
    const owners: Array<{ origin: string; table: string }> = [{ origin: "charging_session", table: "charging_sessions" }, { origin: "service", table: "service_records" }];
    const readingByOwner = new Map<string, Row>();
    if (readingTable) {
      for (const reading of valid.get("odometer_readings")!) {
        const owner = owners.find((o) => o.origin === reading["origin"]);
        if (!owner) continue;
        const ownerId = String(reading["origin_id"]);
        readingByOwner.set(nodeId(owner.table, ownerId), reading);
        if (!present(owner.table, ownerId)) {
          const problem: ImportProblem = { table: "odometer_readings", id: rowKey(readingTable, reading), kind: "referential", reason: `the reading belongs to ${owner.table} ${ownerId}, which is not in the file` };
          problems.push(problem);
          failed.set(nodeId("odometer_readings", problem.id), problem);
        }
      }
      for (const owner of owners) {
        const ownerTable = byName.get(owner.table);
        if (!ownerTable) continue;
        for (const row of valid.get(owner.table)!) {
          if (!readingByOwner.has(nodeId(owner.table, rowKey(ownerTable, row)))) {
            const problem: ImportProblem = { table: owner.table, id: rowKey(ownerTable, row), kind: "referential", reason: "it has no odometer reading in the file" };
            problems.push(problem);
            failed.set(nodeId(owner.table, problem.id), problem);
          }
        }
      }
    }

    // ---- attachment files: present, the right size, and matching their checksum ----
    const attachmentsTable = byName.get("attachments");
    const attachmentProblems = new Set<string>();
    const validAttachments: Analysis["validAttachments"] = [];
    if (attachmentsTable) {
      for (const row of valid.get("attachments")!) {
        const id = rowKey(attachmentsTable, row);
        const name = String(row["storage_name"]);
        const path = `attachments/${name}`;
        let reason: string | null = null;
        if (!SAFE_STORAGE_NAME.test(name) || name === "." || name === "..") reason = `the file name ${name} is not allowed`;
        else if (!reader.has(path)) reason = `the file ${name} is missing from the package`;
        else {
          const bytes = await reader.read(path);
          if (bytes.length !== Number(row["size_bytes"])) reason = `the file ${String(row["original_name"])} has a different size than recorded`;
          else if (sha256(bytes) !== row["checksum_sha256"]) reason = `the file ${String(row["original_name"])} does not match its checksum (it has been altered or damaged)`;
        }
        if (reason) {
          const problem: ImportProblem = { table: "attachments", id, kind: "attachment", reason };
          problems.push(problem);
          failed.set(nodeId("attachments", id), problem);
          attachmentProblems.add(id);
        }
      }
    }

    // ---- what skipping would leave out: failures, then everything that depends on them ----
    const skipped = new Map<string, SkippedRecord>();
    const clears: ClearedLink[] = [];
    const queue: string[] = [];
    for (const [key, problem] of failed) {
      skipped.set(key, { table: problem.table, id: problem.id, direct: true, reason: problem.reason });
      queue.push(key);
    }
    // A skipped record takes the records that point at it, with two exceptions handled below.
    const children = new Map<string, Array<{ table: TableInfo; row: Row; column: string }>>();
    for (const table of schema) {
      for (const row of valid.get(table.name)!) {
        for (const fk of table.foreignKeys) {
          const value = row[fk.column];
          if (value === null || value === undefined) continue;
          const parent = nodeId(fk.parentTable, String(value));
          if (!children.has(parent)) children.set(parent, []);
          children.get(parent)!.push({ table, row, column: fk.column });
        }
      }
    }
    const rootOf = (key: string): string => {
      let current = key;
      for (let i = 0; i < 1000; i++) {
        const cause = skipped.get(current)?.causedBy;
        if (!cause) return current;
        current = nodeId(cause.table, cause.id);
      }
      return current;
    };
    const skip = (child: { table: string; id: string }, cause: { table: string; id: string }, reason: string) => {
      const key = nodeId(child.table, child.id);
      if (skipped.has(key)) return;
      skipped.set(key, { table: child.table, id: child.id, direct: false, reason, causedBy: cause });
      queue.push(key);
    };
    while (queue.length > 0) {
      const key = queue.shift()!;
      const record = skipped.get(key)!;
      for (const child of children.get(key) ?? []) {
        const childId = rowKey(child.table, child.row);
        // The record keeps existing; only its link to a skipped attachment is cleared.
        if (record.table === "attachments" && child.table.name === "service_key_values" && child.column === "attachment_id") {
          if (!skipped.has(nodeId(child.table.name, childId))) {
            clears.push({ table: child.table.name, id: childId, column: child.column, attachmentId: record.id, reason: `the attachment was skipped: ${record.reason}` });
          }
          continue;
        }
        skip({ table: child.table.name, id: childId }, { table: record.table, id: record.id }, `it depends on ${record.table} ${record.id}, which was skipped`);
      }
      // A charge or visit and its odometer reading stand or fall together.
      if (record.table === "odometer_readings") {
        const reading = (valid.get("odometer_readings") ?? []).find((r) => rowKey(readingTable!, r) === record.id);
        const owner = owners.find((o) => o.origin === reading?.["origin"]);
        if (owner && reading) skip({ table: owner.table, id: String(reading["origin_id"]) }, { table: record.table, id: record.id }, `its odometer reading ${record.id} was skipped`);
      }
      if (owners.some((o) => o.table === record.table)) {
        const reading = readingByOwner.get(key);
        if (reading) skip({ table: "odometer_readings", id: rowKey(readingTable!, reading) }, { table: record.table, id: record.id }, `it belongs to ${record.table} ${record.id}, which was skipped`);
      }
    }
    // Links cleared for an attachment are moot when the record holding the link was itself skipped.
    const liveClears = clears.filter((c) => !skipped.has(nodeId(c.table, c.id)));
    // A direct failure says how many other records went with it.
    const counts = new Map<string, number>();
    for (const [key, record] of skipped) if (!record.direct) counts.set(rootOf(key), (counts.get(rootOf(key)) ?? 0) + 1);
    for (const [key, record] of skipped) if (record.direct) record.dependentCount = counts.get(key) ?? 0;

    const report: ImportReport = {
      schemaVersion: manifest.schemaVersion,
      records,
      clean: problems.length === 0,
      problems,
      skipped: [...skipped.values()].sort((a, b) => Number(b.direct) - Number(a.direct) || a.table.localeCompare(b.table) || a.id.localeCompare(b.id)),
      clearedLinks: liveClears,
    };

    for (const row of valid.get("attachments") ?? []) {
      if (!skipped.has(nodeId("attachments", rowKey(attachmentsTable!, row)))) validAttachments.push({ storageName: String(row["storage_name"]), sizeBytes: Number(row["size_bytes"]) });
    }

    return { manifest, staging, schema, report, skipKeys: new Set(skipped.keys()), clears: liveClears, validAttachments, reader };
  } catch (error) {
    await staging.close();
    throw error;
  }
}

/** Checks an export and reports every problem. Stores nothing. */
export async function previewImport(reader: PackageReader, deps: ImportDeps): Promise<ImportReport> {
  const analysis = await analyse(reader, deps);
  try {
    return analysis.report;
  } finally {
    await analysis.staging.close();
  }
}

export async function runImport(reader: PackageReader, deps: ImportDeps, mode: ImportMode): Promise<ImportOutcome> {
  const analysis = await analyse(reader, deps);
  const { staging, report } = analysis;
  try {
    if (!report.clean && mode === "reject") {
      return {
        mode,
        stored: false,
        report,
        notStoredBecause: `${report.problems.length} record${report.problems.length === 1 ? "" : "s"} failed validation, so nothing was imported. Fix the file, or choose to skip the invalid records.`,
      };
    }

    // The live installation must not hold owner data: an import never merges into or overwrites existing records.
    const existing = await sql<{ n: number }>`select count(*) as n from vehicles`.execute(deps.db);
    if (Number(existing.rows[0]?.n) > 0) {
      throw new PackageError("This installation already has vehicles. Import into an empty installation (for example a new data folder), so nothing existing can be overwritten.");
    }

    // Remove what is being left out of staging, clear the links to skipped attachments, then bring staging forward.
    if (analysis.skipKeys.size > 0) {
      for (const table of [...analysis.schema].reverse()) {
        const rows = (await sql<Row>`select * from ${sql.id(table.name)}`.execute(staging.db)).rows;
        for (const row of rows) {
          if (analysis.skipKeys.has(nodeId(table.name, rowKey(table, row)))) {
            const where = sql.join(table.primaryKey.map((c) => sql`${sql.id(c)} = ${row[c] as never}`), sql` and `);
            await sql`delete from ${sql.id(table.name)} where ${where}`.execute(staging.db);
          }
        }
      }
    }
    for (const link of analysis.clears) {
      await sql`update ${sql.id(link.table)} set ${sql.id(link.column)} = null where id = ${link.id}`.execute(staging.db);
    }
    await sql`pragma foreign_keys = on`.execute(staging.db);
    await migrateToLatest(staging.db);
    const violations = (await sql<Row>`pragma foreign_key_check`.execute(staging.db)).rows;
    if (violations.length > 0) throw new PackageError("The data is not consistent after migration; nothing was imported.");

    // ---- copy into the live installation: files first, then one transaction ----
    const liveSchema = await readSchema(deps.db);
    const written: string[] = [];
    try {
      for (const { storageName } of analysis.validAttachments) {
        const bytes = await analysis.reader.read(`attachments/${storageName}`);
        try {
          await deps.attachmentStore.write(storageName, bytes);
          written.push(storageName);
        } catch {
          const present = await deps.attachmentStore.read(storageName).catch(() => null);
          if (!present || sha256(present) !== sha256(bytes)) throw new PackageError(`A different file already exists for attachment ${storageName}; nothing was imported.`);
        }
      }

      const byTable: Record<string, number> = {};
      await deps.db.transaction().execute(async (trx) => {
        await sql`pragma defer_foreign_keys = on`.execute(trx);
        for (const table of [...liveSchema].reverse()) await sql`delete from ${sql.id(table.name)}`.execute(trx);
        for (const table of liveSchema) {
          const rows = (await sql<Row>`select * from ${sql.id(table.name)}`.execute(staging.db)).rows;
          byTable[table.name] = rows.length;
          for (let i = 0; i < rows.length; i += 100) {
            await trx.insertInto(table.name as never).values(rows.slice(i, i + 100) as never).execute();
          }
        }
      });

      return {
        mode,
        stored: true,
        report,
        imported: { records: Object.values(byTable).reduce((a, b) => a + b, 0), attachments: analysis.validAttachments.length, byTable },
      };
    } catch (error) {
      // Nothing was stored: take back the files that were put in place.
      for (const name of written) await deps.attachmentStore.delete(name).catch(() => undefined);
      throw error;
    }
  } finally {
    await staging.close();
  }
}
