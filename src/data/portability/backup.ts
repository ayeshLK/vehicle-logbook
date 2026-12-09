// Backups: a consistent copy of the database plus the attachment files, verified by actually restoring it to a
// temporary place and reading it. Restoring replaces the installation's files completely or not at all.
import { cp, mkdir, mkdtemp, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { sql } from "kysely";
import { ValidationError } from "../../core/errors.js";
import { openConnection } from "../connection.js";
import { appliedMigrations, knownMigrations, migrateToLatest } from "../migrate.js";
import { PackageError, pathExists, sha256 } from "./package.js";

export const BACKUP_FORMAT = "vehicle-logbook-backup";

export interface BackupManifest {
  format: typeof BACKUP_FORMAT;
  formatVersion: 1;
  createdAt: string;
  /** The newest migration applied to the backed-up database. */
  schemaVersion: string;
  database: { file: "vehicle.db"; sha256: string };
  attachments: { directory: "attachments"; files: number };
  counts: Record<string, number>;
}

export interface BackupVerification {
  ok: boolean;
  checkedAt: string;
  problems: string[];
}

export interface BackupInfo {
  name: string;
  createdAt: string | null;
  schemaVersion: string | null;
  attachmentFiles: number | null;
  /** True only when the backup passed verification: it can be read and restored. */
  valid: boolean;
  problems: string[];
}

const COUNTED = ["vehicles", "odometer_readings", "charging_sessions", "service_records", "measurements", "attachments"] as const;
const migrationNumber = (name: string) => Number(name.split("_")[0]);

async function readJson<T>(path: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(path, "utf8")) as T;
  } catch {
    return null;
  }
}

const stamp = (iso: string) => iso.replace(/[-:]/g, "").replace(/\..*$/, "").replace("T", "-");

/** Copies the attachment files (never half-written ones). */
async function copyAttachments(from: string, to: string): Promise<number> {
  await mkdir(to, { recursive: true });
  if (!(await pathExists(from))) return 0;
  let count = 0;
  for (const name of await readdir(from)) {
    if (name.endsWith(".partial")) continue;
    await cp(join(from, name), join(to, name));
    count++;
  }
  return count;
}

/**
 * Writes a snapshot of a database file and its attachment folder to `target`. SQLite's own "vacuum into" gives a
 * consistent copy even while the app is writing, so the app does not need to stop.
 */
export async function snapshot(source: { databaseFile: string; attachmentsDir: string }, target: string, now: () => string): Promise<BackupManifest> {
  await mkdir(target, { recursive: true });
  const connection = openConnection({ filename: source.databaseFile });
  const databaseFile = join(target, "vehicle.db");
  try {
    await sql`vacuum into ${databaseFile}`.execute(connection.db);
    const applied = await appliedMigrations(connection.db);
    const counts: Record<string, number> = {};
    for (const table of COUNTED) counts[table] = Number((await sql<{ n: number }>`select count(*) as n from ${sql.id(table)}`.execute(connection.db)).rows[0]?.n);
    const files = await copyAttachments(source.attachmentsDir, join(target, "attachments"));
    const manifest: BackupManifest = {
      format: BACKUP_FORMAT,
      formatVersion: 1,
      createdAt: now(),
      schemaVersion: applied[applied.length - 1] ?? "",
      database: { file: "vehicle.db", sha256: sha256(await readFile(databaseFile)) },
      attachments: { directory: "attachments", files },
      counts,
    };
    await writeFile(join(target, "backup.json"), `${JSON.stringify(manifest, null, 1)}\n`);
    return manifest;
  } finally {
    await connection.close();
  }
}

/**
 * Proves a backup is usable by restoring it to a temporary folder and reading it: the checksum matches, the database
 * passes SQLite's integrity check, the counts match, every attachment file is there and unchanged, and its schema is
 * one this version understands.
 */
export async function verifyBackup(backupDir: string, now: () => string): Promise<BackupVerification> {
  const problems: string[] = [];
  const manifest = await readJson<BackupManifest>(join(backupDir, "backup.json"));
  if (!manifest || manifest.format !== BACKUP_FORMAT) return { ok: false, checkedAt: now(), problems: ["backup.json is missing or is not a logbook backup."] };

  const dbPath = join(backupDir, "vehicle.db");
  if (!(await pathExists(dbPath))) return { ok: false, checkedAt: now(), problems: ["The database file is missing."] };
  if (sha256(await readFile(dbPath)) !== manifest.database.sha256) return { ok: false, checkedAt: now(), problems: ["The database file does not match its checksum (it has been changed or damaged)."] };

  const temp = await mkdtemp(join(tmpdir(), "logbook-verify-"));
  try {
    await cp(dbPath, join(temp, "vehicle.db"));
    const connection = openConnection({ filename: join(temp, "vehicle.db") });
    try {
      for (const row of (await sql<Record<string, unknown>>`pragma integrity_check`.execute(connection.db)).rows) {
        const text = String(Object.values(row)[0]);
        if (text !== "ok") problems.push(`Database damage: ${text}`);
      }
      const applied = await appliedMigrations(connection.db);
      const latest = (await knownMigrations(connection.db)).at(-1) ?? "";
      const version = applied.at(-1) ?? "";
      if (migrationNumber(version) > migrationNumber(latest)) problems.push(`The backup was made by a newer version of the logbook (database version ${version}).`);
      for (const table of COUNTED) {
        const n = Number((await sql<{ n: number }>`select count(*) as n from ${sql.id(table)}`.execute(connection.db)).rows[0]?.n);
        if (manifest.counts[table] !== undefined && n !== manifest.counts[table]) problems.push(`${table}: the backup holds ${n} records but ${manifest.counts[table]} were recorded.`);
      }
      const attachments = (await sql<Record<string, unknown>>`select storage_name, original_name, size_bytes, checksum_sha256 from attachments`.execute(connection.db)).rows;
      for (const a of attachments) {
        const file = join(backupDir, "attachments", String(a["storage_name"]));
        if (!(await pathExists(file))) {
          problems.push(`The file for "${String(a["original_name"])}" is missing from the backup.`);
          continue;
        }
        const bytes = await readFile(file);
        if (bytes.length !== Number(a["size_bytes"]) || sha256(bytes) !== a["checksum_sha256"]) problems.push(`The file "${String(a["original_name"])}" in the backup does not match its checksum.`);
      }
    } finally {
      await connection.close();
    }
  } catch (error) {
    problems.push(`The backup could not be read: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
  return { ok: problems.length === 0, checkedAt: now(), problems };
}

export interface BackupResult {
  name: string;
  valid: boolean;
  problems: string[];
  manifest: BackupManifest;
}

/** Makes a backup, then verifies it. A backup that fails verification is set aside and is not counted as a valid backup. */
export async function createBackup(source: { databaseFile: string; attachmentsDir: string }, backupsDir: string, now: () => string): Promise<BackupResult> {
  await mkdir(backupsDir, { recursive: true });
  const name = `backup-${stamp(now())}`;
  const partial = join(backupsDir, `${name}.partial`);
  const finalDir = join(backupsDir, name);
  await rm(partial, { recursive: true, force: true });
  const manifest = await snapshot(source, partial, now);
  const verification = await verifyBackup(partial, now);
  await writeFile(join(partial, "verification.json"), `${JSON.stringify(verification, null, 1)}\n`);
  if (await pathExists(finalDir)) await rm(finalDir, { recursive: true, force: true });
  const settledName = verification.ok ? name : `${name}.FAILED`;
  await rename(partial, join(backupsDir, settledName));
  return { name: settledName, valid: verification.ok, problems: verification.problems, manifest };
}

export async function listBackups(backupsDir: string): Promise<BackupInfo[]> {
  if (!(await pathExists(backupsDir))) return [];
  const infos: BackupInfo[] = [];
  for (const entry of await readdir(backupsDir, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.endsWith(".partial")) continue;
    const dir = join(backupsDir, entry.name);
    const manifest = await readJson<BackupManifest>(join(dir, "backup.json"));
    if (!manifest) continue;
    const verification = await readJson<BackupVerification>(join(dir, "verification.json"));
    infos.push({
      name: entry.name,
      createdAt: manifest.createdAt,
      schemaVersion: manifest.schemaVersion,
      attachmentFiles: manifest.attachments.files,
      valid: verification?.ok === true && !entry.name.endsWith(".FAILED"),
      problems: verification?.problems ?? [],
    });
  }
  return infos.sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""));
}

/** Keeps the newest `keep` valid backups and the latest failed one (for the owner to look at); removes the rest. */
export async function pruneBackups(backupsDir: string, keep: number): Promise<string[]> {
  const all = await listBackups(backupsDir);
  const valid = all.filter((b) => b.valid);
  const failed = all.filter((b) => !b.valid);
  const doomed = [...valid.slice(Math.max(1, keep)), ...failed.slice(1)];
  for (const b of doomed) await rm(join(backupsDir, b.name), { recursive: true, force: true });
  return doomed.map((b) => b.name);
}

export interface BackupStatus {
  lastRunAt: string | null;
  lastOk: boolean | null;
  lastError: string | null;
  lastBackup: string | null;
}

export async function readBackupStatus(backupsDir: string): Promise<BackupStatus> {
  return (await readJson<BackupStatus>(join(backupsDir, "status.json"))) ?? { lastRunAt: null, lastOk: null, lastError: null, lastBackup: null };
}

/** One scheduled run: back up, verify, prune, and record the outcome where the owner can see it. */
export async function runScheduledBackup(source: { databaseFile: string; attachmentsDir: string }, backupsDir: string, keep: number, now: () => string): Promise<BackupStatus> {
  let status: BackupStatus;
  try {
    const result = await createBackup(source, backupsDir, now);
    if (result.valid) await pruneBackups(backupsDir, keep);
    status = { lastRunAt: now(), lastOk: result.valid, lastError: result.valid ? null : `The backup failed verification and is not counted: ${result.problems.join(" ")}`, lastBackup: result.name };
  } catch (error) {
    status = { lastRunAt: now(), lastOk: false, lastError: error instanceof Error ? error.message : String(error), lastBackup: null };
  }
  await mkdir(backupsDir, { recursive: true });
  await writeFile(join(backupsDir, "status.json"), `${JSON.stringify(status, null, 1)}\n`);
  return status;
}

// ---- restore -------------------------------------------------------------------------------------------------------

export interface RestoreOptions {
  dataDir: string;
  backupDir: string;
  /** Restoring replaces everything in the installation, so it must be asked for explicitly. */
  confirm: boolean;
  now: () => string;
}

export interface RestoreResult {
  restoredFrom: string;
  /** A snapshot of the state that was replaced, kept so the restore can itself be undone. */
  safetyCopy: string | null;
}

/**
 * Replaces the installation's database and attachments with a backup's. The app must not be running. Order of events:
 * check the backup (nothing is touched if it is damaged), save a safety copy of the current state, prepare the new
 * files beside the old ones and migrate them if they are from an older version, then swap them in. If any step
 * fails, whatever was moved is put back.
 */
export async function restoreBackup(options: RestoreOptions): Promise<RestoreResult> {
  if (!options.confirm) throw new ValidationError([{ field: "confirm", message: "restoring replaces all current data; confirm to continue" }]);
  const { dataDir } = options;
  const backupDir = resolve(options.backupDir);

  const verification = await verifyBackup(backupDir, options.now);
  if (!verification.ok) throw new PackageError(`The backup cannot be restored, and your current data was not touched: ${verification.problems.join(" ")}`);

  const dbFile = join(dataDir, "vehicle.db");
  const attachmentsDir = join(dataDir, "attachments");
  let safetyCopy: string | null = null;
  if (await pathExists(dbFile)) {
    safetyCopy = join(dataDir, "safety", `safety-${stamp(options.now())}`);
    await snapshot({ databaseFile: dbFile, attachmentsDir }, safetyCopy, options.now);
  }

  const staging = join(dataDir, "restore-staging");
  const old = join(dataDir, "restore-old");
  await rm(staging, { recursive: true, force: true });
  await rm(old, { recursive: true, force: true });
  await mkdir(staging, { recursive: true });
  try {
    await cp(join(backupDir, "vehicle.db"), join(staging, "vehicle.db"));
    await copyAttachments(join(backupDir, "attachments"), join(staging, "attachments"));
    // A backup from an older version is brought up to date before it goes live.
    const connection = openConnection({ filename: join(staging, "vehicle.db") });
    try {
      await migrateToLatest(connection.db);
      const check = (await sql<Record<string, unknown>>`pragma integrity_check`.execute(connection.db)).rows;
      if (check.some((r) => String(Object.values(r)[0]) !== "ok")) throw new PackageError("The restored database failed its integrity check; your current data was not touched.");
    } finally {
      await connection.close();
    }
  } catch (error) {
    await rm(staging, { recursive: true, force: true });
    throw error;
  }

  // Swap: move the current files aside, the prepared ones in. Put everything back if a step fails.
  await mkdir(old, { recursive: true });
  const moved: Array<{ from: string; to: string }> = [];
  const move = async (from: string, to: string) => {
    await rename(from, to);
    moved.push({ from, to });
  };
  try {
    for (const suffix of ["", "-wal", "-shm"]) if (await pathExists(dbFile + suffix)) await move(dbFile + suffix, join(old, `vehicle.db${suffix}`));
    if (await pathExists(attachmentsDir)) await move(attachmentsDir, join(old, "attachments"));
    await move(join(staging, "vehicle.db"), dbFile);
    await move(join(staging, "attachments"), attachmentsDir);
  } catch (error) {
    for (const { from, to } of moved.reverse()) await rename(to, from).catch(() => undefined);
    throw new PackageError(`The restore could not be completed and was undone: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
  await rm(old, { recursive: true, force: true });
  return { restoredFrom: backupDir, safetyCopy };
}

const PENDING = "restore-pending.json";
const FAILED = "restore-failed.json";

/** Asks for a restore to be carried out the next time the app starts (the running app cannot replace its own database). */
export async function requestRestore(dataDir: string, backupDir: string, now: () => string): Promise<void> {
  const verification = await verifyBackup(resolve(backupDir), now);
  if (!verification.ok) throw new PackageError(`That backup cannot be restored: ${verification.problems.join(" ")}`);
  await writeFile(join(dataDir, PENDING), `${JSON.stringify({ backupDir: resolve(backupDir), requestedAt: now() })}\n`);
}

export async function pendingRestore(dataDir: string): Promise<{ backupDir: string; requestedAt: string } | null> {
  return readJson(join(dataDir, PENDING));
}

/** Called at start-up, before the database is opened. A failed restore leaves the data as it was and records why. */
export async function applyPendingRestore(dataDir: string, now: () => string): Promise<{ applied: boolean; error?: string }> {
  const pending = await pendingRestore(dataDir);
  if (!pending) return { applied: false };
  await rm(join(dataDir, PENDING), { force: true });
  try {
    await restoreBackup({ dataDir, backupDir: pending.backupDir, confirm: true, now });
    return { applied: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await writeFile(join(dataDir, FAILED), `${JSON.stringify({ at: now(), backupDir: pending.backupDir, error: message })}\n`);
    return { applied: false, error: message };
  }
}

export async function lastRestoreFailure(dataDir: string): Promise<{ at: string; backupDir: string; error: string } | null> {
  return readJson(join(dataDir, FAILED));
}

export async function sizeOf(path: string): Promise<number> {
  try {
    return (await stat(path)).size;
  } catch {
    return 0;
  }
}
