// Reads the structure of the database from the database itself (columns, keys, foreign keys), so exporting,
// validating and importing follow the real schema instead of a second description of it that could drift.
import { sql, type Kysely } from "kysely";
import type { Database } from "../schema.js";

export interface ColumnInfo {
  name: string;
  /** The declared type, upper-case: TEXT, INTEGER or REAL. */
  type: string;
  notNull: boolean;
  primaryKeyPosition: number;
}

export interface ForeignKeyInfo {
  column: string;
  parentTable: string;
  parentColumn: string;
}

export interface TableInfo {
  name: string;
  columns: ColumnInfo[];
  primaryKey: string[];
  foreignKeys: ForeignKeyInfo[];
}

/**
 * Tables that are not part of an export. Credentials never leave the installation; the app's own bookkeeping
 * and the migration history belong to the installation, not to the owner's data.
 */
export const EXCLUDED_TABLES = new Set(["agent_access", "app_meta", "kysely_migration", "kysely_migration_lock"]);

type Raw = Record<string, unknown>;

export async function readSchema(db: Kysely<Database>): Promise<TableInfo[]> {
  const tables = (await sql<{ name: string }>`select name from sqlite_master where type = 'table' and name not like 'sqlite_%' order by name`.execute(db)).rows;
  const result: TableInfo[] = [];
  for (const { name } of tables) {
    if (EXCLUDED_TABLES.has(name)) continue;
    const columns = (await sql<Raw>`select * from pragma_table_info(${name})`.execute(db)).rows.map((c) => ({
      name: String(c["name"]),
      type: String(c["type"]).toUpperCase(),
      notNull: Number(c["notnull"]) === 1,
      primaryKeyPosition: Number(c["pk"]),
    }));
    const foreignKeys = (await sql<Raw>`select * from pragma_foreign_key_list(${name})`.execute(db)).rows.map((f) => ({
      column: String(f["from"]),
      parentTable: String(f["table"]),
      parentColumn: String(f["to"]),
    }));
    result.push({
      name,
      columns,
      primaryKey: columns.filter((c) => c.primaryKeyPosition > 0).sort((a, b) => a.primaryKeyPosition - b.primaryKeyPosition).map((c) => c.name),
      foreignKeys,
    });
  }
  return orderForInsert(result);
}

/** Parents before children, so rows can be inserted (and later deleted in reverse) without breaking a foreign key. */
export function orderForInsert(tables: TableInfo[]): TableInfo[] {
  const byName = new Map(tables.map((t) => [t.name, t]));
  const ordered: TableInfo[] = [];
  const done = new Set<string>();
  const visiting = new Set<string>();
  const visit = (table: TableInfo) => {
    if (done.has(table.name)) return;
    if (visiting.has(table.name)) throw new Error(`Foreign keys form a cycle at ${table.name}`);
    visiting.add(table.name);
    for (const fk of table.foreignKeys) {
      const parent = byName.get(fk.parentTable);
      if (parent && parent !== table) visit(parent);
    }
    visiting.delete(table.name);
    done.add(table.name);
    ordered.push(table);
  };
  [...tables].sort((a, b) => a.name.localeCompare(b.name)).forEach(visit);
  return ordered;
}

/** A row's identity within its table: the primary key values joined, for example "id" or "recordId|workTypeId". */
export function rowKey(table: TableInfo, row: Record<string, unknown>): string {
  return table.primaryKey.map((c) => String(row[c])).join("|");
}
