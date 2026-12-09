// Full export: every record type, its history, the audit trail and the configuration, as plain JSON files, plus the
// attachment files. Nothing in it depends on SQLite, so it can be loaded into any other database.
import { sql, type Kysely } from "kysely";
import type { AttachmentStore } from "../../core/ports.js";
import { appliedMigrations } from "../migrate.js";
import type { Database } from "../schema.js";
import { EXCLUDED_TABLES, readSchema, type TableInfo } from "./schema-info.js";
import { sha256, type PackageWriter } from "./package.js";

export const EXPORT_FORMAT = "vehicle-logbook-export";
export const EXPORT_FORMAT_VERSION = 1;

export interface ExportManifest {
  format: typeof EXPORT_FORMAT;
  formatVersion: number;
  /** The newest database migration the data was exported from. Import reads it at this version, then migrates forward. */
  schemaVersion: string;
  exportedAt: string;
  /** One file per table: data/<table>.json holds an array of rows with the column names as keys. */
  tables: Record<string, { file: string; rows: number }>;
  attachments: { count: number; directory: "attachments"; missingFiles: string[] };
  /** What was deliberately left out. */
  excluded: string[];
  /** SHA-256 of every data file and attachment file, to detect a damaged package. */
  checksums: Record<string, string>;
}

export const README = `Vehicle logbook export
======================

This folder is a complete, database-independent copy of the logbook.

manifest.json        what this is, the schema version it was made from, and a checksum for every file
data/<table>.json    one file per table: an array of rows; each row is an object of column name -> value
attachments/<name>   the garage documents, exactly as uploaded; the "storage_name" column of the
                     "attachments" table names the file for each row

Notes
- Timestamps are UTC ISO 8601 text. Money is an integer in minor units (1850000 with currency LKR is 18,500.00).
  Energy is an integer in watt-hours. Measurement values are numbers. Missing values are null, never 0.
- Primary keys are UUID text. Relationships are the "<name>_id" columns and are listed in the table files.
- Left out on purpose: the agent's access token and the app's own bookkeeping.
- To load it into another database, create the tables, then insert the rows of each file in the order of
  manifest.json "tables" (parents before children).
`;

export interface ExportDeps {
  db: Kysely<Database>;
  attachmentStore: AttachmentStore;
  now: () => string;
}

const stable = (value: unknown) => `${JSON.stringify(value, null, 1)}\n`;

export async function writeExport(deps: ExportDeps, writer: PackageWriter): Promise<ExportManifest> {
  const schema = await readSchema(deps.db);
  const applied = await appliedMigrations(deps.db);
  const checksums: Record<string, string> = {};
  const tables: ExportManifest["tables"] = {};
  const missingFiles: string[] = [];
  let attachmentCount = 0;

  for (const table of schema) {
    const rows = await rowsOf(deps.db, table);
    const file = `data/${table.name}.json`;
    const text = stable(rows);
    await writer.write(file, text);
    checksums[file] = sha256(text);
    tables[table.name] = { file, rows: rows.length };

    if (table.name === "attachments") {
      for (const row of rows) {
        const storageName = String(row["storage_name"]);
        const path = `attachments/${storageName}`;
        try {
          const bytes = await deps.attachmentStore.read(storageName);
          await writer.write(path, bytes);
          checksums[path] = sha256(bytes);
          attachmentCount++;
        } catch {
          // The file is gone from disk. The row is still exported, and the integrity check reports the loss.
          missingFiles.push(storageName);
        }
      }
    }
  }

  const manifest: ExportManifest = {
    format: EXPORT_FORMAT,
    formatVersion: EXPORT_FORMAT_VERSION,
    schemaVersion: applied[applied.length - 1] ?? "",
    exportedAt: deps.now(),
    tables,
    attachments: { count: attachmentCount, directory: "attachments", missingFiles },
    excluded: [...EXCLUDED_TABLES].sort(),
    checksums,
  };
  await writer.write("manifest.json", stable(manifest));
  await writer.write("README.txt", README);
  return manifest;
}

async function rowsOf(db: Kysely<Database>, table: TableInfo): Promise<Array<Record<string, unknown>>> {
  const order = table.primaryKey.length > 0 ? sql.join(table.primaryKey.map((c) => sql.id(c))) : sql`1`;
  const result = await sql<Record<string, unknown>>`select * from ${sql.id(table.name)} order by ${order}`.execute(db);
  return result.rows;
}
