// Data-access layer: the only place that knows about the database and its driver.
// Exposes async repository functions; no driver types leave this directory.
export const DATA_MODULE = "data" as const;

export { openConnection } from "./connection.js";
export type { Connection, ConnectionOptions } from "./connection.js";
export { migrateToLatest, appliedMigrations } from "./migrate.js";
export type { MigrationReport } from "./migrate.js";
export { LATEST_SCHEMA_VERSION } from "./migrations/index.js";
export type { Database } from "./schema.js";
export { newId, nowUtc, toUtcIso } from "./conventions.js";
export { createStrictTable } from "./sqlite-ddl.js";
export { createSettingsRepository } from "./settings-repository.js";
export { createRepositories, createUnitOfWork } from "./unit-of-work.js";
export { createFileAttachmentStore, createMemoryAttachmentStore } from "./attachment-store.js";
export { createAgentRepository } from "./agent-repository.js";
export { createPortabilityService } from "./portability/service.js";
export type { PortabilityService, PackageSource } from "./portability/service.js";
export { applyPendingRestore, lastRestoreFailure, pendingRestore, restoreBackup, runScheduledBackup, readBackupStatus } from "./portability/backup.js";
export { PackageError } from "./portability/package.js";
export type { ImportMode, ImportOutcome, ImportReport } from "./portability/import.js";
export type { IntegrityReport } from "./portability/integrity.js";
