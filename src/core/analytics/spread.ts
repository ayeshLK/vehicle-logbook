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

import type { Measurement, ServiceRecordHead } from "../ports.js";

export interface SpreadPoint {
  serviceRecordId: string;
  /** The visit, stamped noon UTC on its date. */
  observedAt: string;
  odometer: number;
  /** Maximum minus minimum cell voltage, in volts. */
  spreadVolts: number;
  /** The state of charge reported at the visit; the spread is only meaningful next to it. */
  socPercent: number | null;
  /** True when this point should not be compared directly with the previous one. */
  notComparableWithPrevious: boolean;
}

/** The latest measurement of each service record, so a repeated reading does not double count. */
function latestByRecord(measurements: Measurement[]): Map<string, Measurement> {
  const latest = new Map<string, Measurement>();
  for (const m of measurements) {
    if (m.serviceRecordId === null) continue;
    const held = latest.get(m.serviceRecordId);
    if (!held || m.observedAt > held.observedAt || (m.observedAt === held.observedAt && m.createdAt >= held.createdAt)) {
      latest.set(m.serviceRecordId, m);
    }
  }
  return latest;
}

/**
 * Cell voltage spread for each service where both the maximum and the minimum were recorded.
 * A service with only one of them has no spread, and a spread below zero (a maximum under the
 * minimum, which is a data error) is left out rather than shown.
 *
 * Spreads at very different states of charge are not alike. A point is marked as not directly
 * comparable with the one before it when their states of charge differ by more than the
 * tolerance, or when either is unknown and so cannot be judged.
 */
export function computeCellSpread(input: {
  minMeasurements: Measurement[];
  maxMeasurements: Measurement[];
  records: Map<string, Pick<ServiceRecordHead, "date" | "odometer" | "socPercent">>;
  socTolerancePoints: number;
}): SpreadPoint[] {
  const mins = latestByRecord(input.minMeasurements);
  const maxs = latestByRecord(input.maxMeasurements);

  const points: SpreadPoint[] = [];
  for (const [recordId, max] of maxs) {
    const min = mins.get(recordId);
    const record = input.records.get(recordId);
    if (!min || !record) continue;
    const spreadVolts = max.value - min.value;
    if (spreadVolts < 0) continue;
    points.push({
      serviceRecordId: recordId,
      observedAt: `${record.date}T12:00:00.000Z`,
      odometer: record.odometer,
      spreadVolts,
      socPercent: record.socPercent,
      notComparableWithPrevious: false,
    });
  }

  points.sort((a, b) => a.observedAt.localeCompare(b.observedAt));
  for (let i = 1; i < points.length; i++) {
    const before = points[i - 1]!.socPercent;
    const now = points[i]!.socPercent;
    points[i]!.notComparableWithPrevious =
      before === null || now === null || Math.abs(now - before) > input.socTolerancePoints;
  }
  return points;
}
