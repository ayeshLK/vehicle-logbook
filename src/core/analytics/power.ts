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

import type { ChargingSession, ChargingType } from "../ports.js";

export interface PowerPoint {
  sessionId: string;
  observedAt: string;
  odometer: number;
  chargingType: ChargingType;
  /** Average power over the session, in kW: charger-side energy over duration. Never entered by hand. */
  averageKw: number;
  /** Peak power in kW, where the owner recorded one. */
  peakKw: number | null;
  /**
   * The state-of-charge range the session covered. Average power depends heavily on it, so two
   * sessions are only comparable when their ranges are alike; no degradation is inferred here.
   */
  startSocPercent: number | null;
  endSocPercent: number | null;
}

/** Average and peak charging power per session, oldest first. */
export function computePowerPoints(sessions: ChargingSession[]): PowerPoint[] {
  return [...sessions]
    .sort((a, b) => a.startedAt.localeCompare(b.startedAt))
    .map((s) => ({
      sessionId: s.id,
      observedAt: s.startedAt,
      odometer: s.odometer,
      chargingType: s.chargingType,
      averageKw: s.chargerEnergyWh / 1000 / (s.durationMinutes / 60),
      peakKw: s.peakPowerW === null ? null : s.peakPowerW / 1000,
      startSocPercent: s.startSocPercent,
      endSocPercent: s.endSocPercent,
    }));
}
