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

import { z } from "zod";

/**
 * Every configurable threshold, with its documented default (design decision 10).
 * All defaults are starting values to be tuned on real data (task 10.3).
 * Distance settings are in the vehicle's own distance unit.
 */
export const SETTING_DEFINITIONS = {
  odometerJumpCeilingPerDay: {
    default: 1000,
    schema: z.number().positive().max(100_000),
    description: "Implied distance per day above which an odometer reading warns (distance units/day)",
  },
  duplicateSessionStartToleranceMinutes: {
    default: 30,
    schema: z.number().int().min(0).max(1440),
    description: "Start-time difference within which a new charging session may be a duplicate (minutes)",
  },
  duplicateSessionEnergyTolerancePercent: {
    default: 2,
    schema: z.number().min(0).max(100),
    description: "Charger-side energy difference within which a new session may be a duplicate (percent)",
  },
  batteryAboveChargerTolerancePercent: {
    default: 2,
    schema: z.number().min(0).max(100),
    description: "How far battery-side energy may exceed charger-side energy before warning (percent)",
  },
  capacityMinSocChangePoints: {
    default: 30,
    schema: z.number().int().min(1).max(100),
    description: "Minimum state-of-charge change for a session to count toward the capacity estimate (points)",
  },
  capacityEstimatesForCorrection: {
    default: 5,
    schema: z.number().int().min(1).max(50),
    description: "Number of latest qualifying capacity estimates whose median is used in the efficiency correction",
  },
  efficiencyMinWindowDistance: {
    default: 50,
    schema: z.number().min(0).max(100_000),
    description: "Minimum distance of an efficiency window before it produces a value (distance units)",
  },
  cellSpreadSocTolerancePoints: {
    default: 10,
    schema: z.number().int().min(0).max(100),
    description: "State-of-charge difference beyond which two cell-spread readings are not comparable (points)",
  },
  projectionMinPoints: {
    default: 4,
    schema: z.number().int().min(2).max(100),
    description: "Minimum number of points before a chart shows a projection",
  },
  dueSoonDistance: {
    default: 1000,
    schema: z.number().min(0).max(100_000),
    description: "Distance before a next-due odometer at which an item becomes due soon (distance units)",
  },
  dueSoonDays: {
    default: 30,
    schema: z.number().int().min(0).max(3650),
    description: "Days before a next-due date at which an item becomes due soon",
  },
  staleOdometerDays: {
    default: 14,
    schema: z.number().int().min(1).max(3650),
    description: "Age of the latest odometer reading after which distance-based status may be out of date (days)",
  },
  dueEstimateMinReadings: {
    default: 3,
    schema: z.number().int().min(2).max(100),
    description: "Minimum recent readings needed before a time-to-due estimate is shown",
  },
  dueEstimateWindowDays: {
    default: 30,
    schema: z.number().int().min(1).max(365),
    description: "Length of the recent period used for the time-to-due estimate (days)",
  },
} as const;

export type SettingKey = keyof typeof SETTING_DEFINITIONS;
export type Settings = Record<SettingKey, number>;

export const SETTING_KEYS = Object.keys(SETTING_DEFINITIONS) as SettingKey[];

export class InvalidSettingError extends Error {
  constructor(
    public readonly key: string,
    reason: string,
  ) {
    super(`Invalid setting "${key}": ${reason}`);
    this.name = "InvalidSettingError";
  }
}

export function isSettingKey(key: string): key is SettingKey {
  return Object.hasOwn(SETTING_DEFINITIONS, key);
}

/** Returns the validated value, or throws InvalidSettingError. */
export function validateSetting(key: string, value: unknown): number {
  if (!isSettingKey(key)) throw new InvalidSettingError(key, "unknown setting");
  const parsed = SETTING_DEFINITIONS[key].schema.safeParse(value);
  if (!parsed.success) {
    throw new InvalidSettingError(key, parsed.error.issues.map((i) => i.message).join("; "));
  }
  return parsed.data;
}

export function defaultSettings(): Settings {
  return Object.fromEntries(SETTING_KEYS.map((k) => [k, SETTING_DEFINITIONS[k].default])) as Settings;
}

/** Storage for the values the owner has changed from their defaults. Implemented by the data layer. */
export interface SettingsRepository {
  getOverrides(): Promise<Partial<Record<string, string>>>;
  setOverride(key: SettingKey, value: string): Promise<void>;
  deleteOverride(key: SettingKey): Promise<void>;
}

export interface SettingsService {
  /** Defaults merged with the owner's changes. */
  getAll(): Promise<Settings>;
  get(key: SettingKey): Promise<number>;
  /** Validates, then stores. Throws InvalidSettingError and stores nothing on a bad value. */
  set(key: string, value: unknown): Promise<number>;
  /** Returns a setting to its default. */
  reset(key: string): Promise<number>;
}

export function createSettingsService(repository: SettingsRepository): SettingsService {
  async function getAll(): Promise<Settings> {
    const result = defaultSettings();
    const overrides = await repository.getOverrides();
    for (const key of SETTING_KEYS) {
      const stored = overrides[key];
      if (stored === undefined) continue;
      try {
        result[key] = validateSetting(key, Number(stored));
      } catch {
        // A stored value that no longer validates (for example after the allowed range was
        // tightened) falls back to the default rather than breaking every caller.
      }
    }
    return result;
  }

  return {
    getAll,
    async get(key) {
      return (await getAll())[key];
    },
    async set(key, value) {
      const valid = validateSetting(key, value);
      await repository.setOverride(key as SettingKey, String(valid));
      return valid;
    },
    async reset(key) {
      if (!isSettingKey(key)) throw new InvalidSettingError(key, "unknown setting");
      await repository.deleteOverride(key);
      return SETTING_DEFINITIONS[key].default;
    },
  };
}
