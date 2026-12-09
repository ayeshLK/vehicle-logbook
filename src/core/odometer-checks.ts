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

import type { OdometerReading } from "./ports.js";
import type { Warning } from "./result.js";

const MS_PER_DAY = 86_400_000;
/** Readings closer together than this are treated as an hour apart when computing distance per day. */
const MIN_ELAPSED_DAYS = 1 / 24;

export interface ReadingCheckInput {
  recordedAt: string;
  value: number;
  before: OdometerReading | null;
  after: OdometerReading | null;
  /** Implied distance per day above which a jump is flagged (distance units/day). */
  ceilingPerDay: number;
}

function describe(neighbour: OdometerReading): string {
  return `${neighbour.value} on ${neighbour.recordedAt.slice(0, 10)}`;
}

function impliedPerDay(recordedAt: string, value: number, neighbour: OdometerReading): number {
  const elapsedMs = Math.abs(Date.parse(recordedAt) - Date.parse(neighbour.recordedAt));
  const days = Math.max(elapsedMs / MS_PER_DAY, MIN_ELAPSED_DAYS);
  return Math.abs(value - neighbour.value) / days;
}

/**
 * Compares a reading with its neighbours by timestamp (spec: vehicle-odometer).
 *
 * - A reading must not be lower than the one before it or higher than the one after it.
 *   Equal values are fine. A back-filled reading is therefore judged against the readings
 *   on either side of its own date, not against the latest one.
 * - Where the order is right, the distance implied per day is checked against the ceiling,
 *   which catches an extra digit. The warning names the neighbour the jump is measured against.
 */
export function checkReading(input: ReadingCheckInput): Warning[] {
  const { recordedAt, value, before, after, ceilingPerDay } = input;
  const warnings: Warning[] = [];

  if (before) {
    if (value < before.value) {
      warnings.push({
        code: "odometer_lower_than_previous",
        message: `Lower than the earlier reading (${describe(before)}).`,
        details: { neighbour: "previous", neighbourValue: before.value, neighbourAt: before.recordedAt },
      });
    } else if (impliedPerDay(recordedAt, value, before) > ceilingPerDay) {
      warnings.push({
        code: "odometer_jump_from_previous",
        message: `Implies more than ${ceilingPerDay} per day since the earlier reading (${describe(before)}).`,
        details: { neighbour: "previous", neighbourValue: before.value, neighbourAt: before.recordedAt },
      });
    }
  }

  if (after) {
    if (value > after.value) {
      warnings.push({
        code: "odometer_higher_than_next",
        message: `Higher than the later reading (${describe(after)}).`,
        details: { neighbour: "next", neighbourValue: after.value, neighbourAt: after.recordedAt },
      });
    } else if (impliedPerDay(recordedAt, value, after) > ceilingPerDay) {
      warnings.push({
        code: "odometer_jump_to_next",
        message: `Implies more than ${ceilingPerDay} per day before the later reading (${describe(after)}).`,
        details: { neighbour: "next", neighbourValue: after.value, neighbourAt: after.recordedAt },
      });
    }
  }

  return warnings;
}
