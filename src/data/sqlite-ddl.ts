import { sql, type Kysely } from "kysely";

/**
 * SQLite-only DDL is isolated in this file (design decision 2). STRICT tables make SQLite
 * reject a value that does not match its declared column type, the way a server database
 * would. On another database this helper would emit a plain CREATE TABLE.
 *
 * `columns` is the column and constraint list exactly as it would appear inside the
 * parentheses of CREATE TABLE. Table and column names come from code, never from input.
 */
// `any` on purpose: DDL is schema-agnostic and must accept both typed and untyped handles.
export async function createStrictTable(db: Kysely<any>, name: string, columns: string): Promise<void> {
  await sql.raw(`CREATE TABLE ${name} (${columns}) STRICT`).execute(db);
}
