// The portability operations the adapters use: export, import, CSV, backups, the integrity check and vehicle deletion.
import { dirname, join } from "node:path";
import type { Kysely } from "kysely";
import { ValidationError } from "../../core/errors.js";
import type { AttachmentStore } from "../../core/ports.js";
import type { Database } from "../schema.js";
import { createBackup, lastRestoreFailure, listBackups, pendingRestore, readBackupStatus, requestRestore, type BackupInfo, type BackupResult, type BackupStatus } from "./backup.js";
import { buildCsvFiles } from "./csv.js";
import { deleteVehiclePermanently, type DeletedVehicleSummary } from "./delete-vehicle.js";
import { writeExport, type ExportManifest } from "./export.js";
import { runImport, previewImport, type ImportMode, type ImportOutcome, type ImportReport } from "./import.js";
import { checkIntegrity, type IntegrityReport } from "./integrity.js";
import { PackageError, directoryWriter, readerFromDirectory, readerFromZip, zipWriter, type PackageReader } from "./package.js";

/** An export or backup to read: the bytes of a zip, or a folder on this computer. */
export type PackageSource = { zip: Uint8Array } | { directory: string };

export interface PortabilityDeps {
  db: Kysely<Database>;
  attachmentStore: AttachmentStore;
  /** The database file, or null for an in-memory database (which cannot be backed up or restored). */
  databaseFile: string | null;
  attachmentsDir: string | null;
  backupsDir: string | null;
  now: () => string;
}

async function reader(source: PackageSource): Promise<PackageReader> {
  return "zip" in source ? readerFromZip(source.zip) : readerFromDirectory(source.directory);
}

export function createPortabilityService(deps: PortabilityDeps) {
  const needBackups = () => {
    if (!deps.databaseFile || !deps.attachmentsDir || !deps.backupsDir) throw new PackageError("Backups need a database on disk; this installation is in memory.");
    return { databaseFile: deps.databaseFile, attachmentsDir: deps.attachmentsDir, backupsDir: deps.backupsDir };
  };

  return {
    /** The full export as one zip, with the manifest. */
    async exportZip(): Promise<{ bytes: Uint8Array; manifest: ExportManifest }> {
      const writer = zipWriter();
      const manifest = await writeExport(deps, writer);
      return { bytes: writer.finish(), manifest };
    },

    async exportToDirectory(directory: string): Promise<ExportManifest> {
      return writeExport(deps, directoryWriter(directory));
    },

    /** One CSV per record type, zipped, for a spreadsheet. */
    async csvZip(): Promise<Uint8Array> {
      const writer = zipWriter();
      for (const [name, text] of Object.entries(await buildCsvFiles(deps.db))) await writer.write(name, text);
      return writer.finish();
    },

    /** Checks an export and reports every problem; stores nothing. */
    async previewImport(source: PackageSource): Promise<ImportReport> {
      return previewImport(await reader(source), deps);
    },

    /** Imports an export. By default ("reject") any failing record means nothing is imported. */
    async importPackage(source: PackageSource, mode: ImportMode = "reject"): Promise<ImportOutcome> {
      if (mode !== "reject" && mode !== "skip") throw new ValidationError([{ field: "mode", message: "mode must be reject or skip" }]);
      return runImport(await reader(source), deps, mode);
    },

    integrity(): Promise<IntegrityReport> {
      return checkIntegrity(deps);
    },

    deleteVehicle(vehicleId: string, confirmName: string): Promise<DeletedVehicleSummary> {
      return deleteVehiclePermanently(deps, vehicleId, confirmName);
    },

    backups: {
      /** Backs up now, verifies the result by restoring it to a temporary place, and prunes old ones. */
      async create(): Promise<BackupResult> {
        const { databaseFile, attachmentsDir, backupsDir } = needBackups();
        return createBackup({ databaseFile, attachmentsDir }, backupsDir, deps.now);
      },
      async list(): Promise<{
        backups: BackupInfo[];
        status: BackupStatus;
        folder: string | null;
        /** A restore waiting for the next start of the app, and the last one that could not be carried out. */
        pendingRestore: { backupDir: string; requestedAt: string } | null;
        lastRestoreFailure: { at: string; backupDir: string; error: string } | null;
      }> {
        const empty = { lastRunAt: null, lastOk: null, lastError: null, lastBackup: null };
        if (!deps.backupsDir || !deps.databaseFile) return { backups: [], status: empty, folder: null, pendingRestore: null, lastRestoreFailure: null };
        const dataDir = dirname(deps.databaseFile);
        return {
          backups: await listBackups(deps.backupsDir),
          status: await readBackupStatus(deps.backupsDir),
          folder: deps.backupsDir,
          pendingRestore: await pendingRestore(dataDir),
          lastRestoreFailure: await lastRestoreFailure(dataDir),
        };
      },
      /** Restoring replaces the database, which the running app holds open: it is carried out at the next start. */
      async scheduleRestore(name: string): Promise<{ name: string }> {
        const { databaseFile, backupsDir } = needBackups();
        if (!/^[A-Za-z0-9._-]+$/.test(name)) throw new ValidationError([{ field: "name", message: "not a backup name" }]);
        await requestRestore(dirname(databaseFile), join(backupsDir, name), deps.now);
        return { name };
      },
    },
  };
}

export type PortabilityService = ReturnType<typeof createPortabilityService>;
