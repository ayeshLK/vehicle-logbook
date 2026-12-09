// Copyright 2026 Ayesh Almeida
//
// Licensed under the Apache License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
//     http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.

import { dirname, join } from "node:path";
import {
  analyticsSources,
  createAnalyticsService,
  createChargingService,
  createDueService,
  createMeasurementService,
  createOdometerService,
  createServiceRecordService,
  createAgentService,
  createSettingsService,
  type AgentService,
  createVehicleService,
  type AnalyticsService,
  type AttachmentStore,
  type ChargingService,
  type DueService,
  type MeasurementService,
  type OdometerService,
  type ServiceRecordService,
  type SettingsService,
  type UnitOfWork,
  type VehicleService,
} from "./core/index.js";
import {
  createFileAttachmentStore,
  createMemoryAttachmentStore,
  createAgentRepository,
  createPortabilityService,
  type PortabilityService,
  createSettingsRepository,
  createUnitOfWork,
  migrateToLatest,
  newId,
  nowUtc,
  openConnection,
} from "./data/index.js";

export interface AppOptions {
  /** Database file, or ":memory:" for tests. */
  filename: string;
  /**
   * Where attachment files are kept. Defaults to an "attachments" folder beside the database
   * file, or to memory for a ":memory:" database.
   */
  attachmentsDir?: string;
  /** Where backups are kept. Defaults to a "backups" folder beside the database file. */
  backupsDir?: string;
  /** Overrides the attachment store entirely (tests). */
  attachmentStore?: AttachmentStore;
  newId?: () => string;
  now?: () => string;
}

export interface App {
  /**
   * For composing several domain operations in one transaction (a charging session and the
   * odometer reading it owns, for example). Adapters call services, not this.
   */
  uow: UnitOfWork;
  settings: SettingsService;
  /** The agent's token, access level and audit trail. */
  agent: AgentService;
  /** Export, import, backups, the integrity check and permanent vehicle deletion. */
  portability: PortabilityService;
  vehicles: VehicleService;
  odometer: OdometerService;
  charging: ChargingService;
  serviceRecords: ServiceRecordService;
  due: DueService;
  /** Efficiency, capacity estimate, charging efficiency and power, cell spread, and cost reports. */
  analytics: AnalyticsService;
  /** Metrics (definitions, promotion, chart history) and measurements (recording, weekly check). */
  metrics: MeasurementService["metrics"];
  measurements: MeasurementService["measurements"];
  close(): Promise<void>;
}

/**
 * The composition root: the one place that wires the core to the data layer.
 * Adapters (web, MCP) receive an App and never touch the data layer directly.
 */
export async function createApp(options: AppOptions): Promise<App> {
  const connection = openConnection({ filename: options.filename });
  await migrateToLatest(connection.db);

  const uow = createUnitOfWork(connection.db);
  const settings = createSettingsService(createSettingsRepository(connection.db));
  const deps = {
    uow,
    getSettings: () => settings.getAll(),
    newId: options.newId ?? newId,
    now: options.now ?? nowUtc,
  };

  const attachmentStore =
    options.attachmentStore ??
    (options.filename === ":memory:"
      ? createMemoryAttachmentStore()
      : createFileAttachmentStore(options.attachmentsDir ?? join(dirname(options.filename), "attachments")));

  const onDisk = options.filename !== ":memory:";
  const dataDir = onDisk ? dirname(options.filename) : null;
  const portability = createPortabilityService({
    db: connection.db,
    attachmentStore,
    databaseFile: onDisk ? options.filename : null,
    attachmentsDir: onDisk ? (options.attachmentsDir ?? join(dirname(options.filename), "attachments")) : null,
    backupsDir: onDisk ? (options.backupsDir ?? join(dataDir!, "backups")) : null,
    now: deps.now,
  });

  const measurementService = createMeasurementService(deps);
  // Computed analytics are charted like any metric: each registers as a derived-metric source.
  for (const [derivedKey, source] of Object.entries(analyticsSources)) {
    measurementService.metrics.registerDerivedSource(derivedKey, source);
  }

  return {
    analytics: createAnalyticsService(deps),
    uow,
    settings,
    portability,
    agent: createAgentService({ repository: createAgentRepository(connection.db), newId: deps.newId, now: deps.now }),
    metrics: measurementService.metrics,
    measurements: measurementService.measurements,
    vehicles: createVehicleService(deps),
    odometer: createOdometerService(deps),
    charging: createChargingService(deps),
    serviceRecords: createServiceRecordService({ ...deps, attachmentStore }),
    due: createDueService(deps),
    close: connection.close,
  };
}
