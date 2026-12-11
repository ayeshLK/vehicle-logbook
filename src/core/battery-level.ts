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

// The latest battery level a vehicle is known to have: the newest of the levels on its odometer readings and the levels at the end of
// its charges. Worked out when asked, and nothing is stored, so edited and older charges are covered and the analytics are not touched.
import type { ChargingSession, OdometerReading } from "./ports.js";

export interface BatteryLevel {
  percent: number;
  /** When the level applies: the reading's time, or when the charge ended. UTC ISO 8601. */
  at: string;
  source: "reading" | "charging_session";
  /** The id of the reading or charging session it came from. */
  originId: string;
}

/** When a charge ended: its start plus its duration. */
export function chargeEndedAt(session: Pick<ChargingSession, "startedAt" | "durationMinutes">): string {
  return new Date(Date.parse(session.startedAt) + session.durationMinutes * 60_000).toISOString();
}

/**
 * The newest battery level among the readings that carry one and the charges that have a level after charging. A charge counts from
 * when it ended. On an exact tie the reading wins, being a direct observation. Null when nothing carries a level.
 */
export function latestBatteryLevel(
  readings: Array<Pick<OdometerReading, "id" | "recordedAt" | "socPercent">>,
  sessions: Array<Pick<ChargingSession, "id" | "startedAt" | "durationMinutes" | "endSocPercent">>,
): BatteryLevel | null {
  let best: BatteryLevel | null = null;
  const consider = (candidate: BatteryLevel) => {
    if (best === null || Date.parse(candidate.at) > Date.parse(best.at) || (candidate.at === best.at && candidate.source === "reading" && best.source !== "reading")) {
      best = candidate;
    }
  };
  for (const r of readings) {
    if (r.socPercent !== null) consider({ percent: r.socPercent, at: new Date(r.recordedAt).toISOString(), source: "reading", originId: r.id });
  }
  for (const s of sessions) {
    if (s.endSocPercent !== null) consider({ percent: s.endSocPercent, at: chargeEndedAt(s), source: "charging_session", originId: s.id });
  }
  return best;
}
