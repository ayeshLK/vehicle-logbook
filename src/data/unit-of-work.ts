import type { Kysely } from "kysely";
import type { Repositories, UnitOfWork } from "../core/ports.js";
import { createChargingSessionRepository, createChargingSourceRepository } from "./charging-repository.js";
import { createMeasurementRepository, createMetricRepository } from "./metric-repository.js";
import { createOdometerRepository } from "./odometer-repository.js";
import type { Database } from "./schema.js";
import {
  createAttachmentRepository,
  createKeyValueRepository,
  createServiceRecordRepository,
  createWorkTypeRepository,
} from "./service-repository.js";
import { createVehicleRepository } from "./vehicle-repository.js";

/** Every repository bound to one database handle (the root connection or an open transaction). */
export function createRepositories(db: Kysely<Database>): Repositories {
  return {
    vehicles: createVehicleRepository(db),
    odometer: createOdometerRepository(db),
    chargingSources: createChargingSourceRepository(db),
    chargingSessions: createChargingSessionRepository(db),
    workTypes: createWorkTypeRepository(db),
    serviceRecords: createServiceRecordRepository(db),
    keyValues: createKeyValueRepository(db),
    attachments: createAttachmentRepository(db),
    metrics: createMetricRepository(db),
    measurements: createMeasurementRepository(db),
  };
}

/** Runs work in one transaction; it commits when the work resolves and rolls back when it throws. */
export function createUnitOfWork(db: Kysely<Database>): UnitOfWork {
  return {
    run: (work) => db.transaction().execute((trx) => work(createRepositories(trx))),
  };
}
