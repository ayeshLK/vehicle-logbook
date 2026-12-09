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

import { RecordsClosedError } from "./errors.js";
import type { Vehicle } from "./ports.js";

/** The date part (YYYY-MM-DD) of a UTC timestamp or a plain date. */
export function datePart(timestampOrDate: string): string {
  return timestampOrDate.slice(0, 10);
}

/**
 * A sold or retired vehicle takes no new records dated after its closing date
 * (spec: vehicle-odometer, "No new records for a sold vehicle"). Every service that
 * creates a record for a vehicle calls this first.
 */
export function assertAcceptsRecordDated(vehicle: Vehicle, timestampOrDate: string): void {
  if (vehicle.status === "active" || vehicle.statusDate === null) return;
  if (datePart(timestampOrDate) > vehicle.statusDate) {
    throw new RecordsClosedError(
      `Vehicle "${vehicle.name}" was ${vehicle.status} on ${vehicle.statusDate}; ` +
        `records dated ${datePart(timestampOrDate)} are not accepted. Reactivate the vehicle to continue.`,
    );
  }
}
