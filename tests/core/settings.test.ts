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

import { describe, expect, it } from "vitest";
import {
  InvalidSettingError,
  SETTING_DEFINITIONS,
  SETTING_KEYS,
  createSettingsService,
  defaultSettings,
  type SettingsRepository,
} from "../../src/core/index.js";

function fakeRepository(initial: Record<string, string> = {}): SettingsRepository & { store: Record<string, string> } {
  const store = { ...initial };
  return {
    store,
    async getOverrides() {
      return { ...store };
    },
    async setOverride(key, value) {
      store[key] = value;
    },
    async deleteOverride(key) {
      delete store[key];
    },
  };
}

describe("setting defaults", () => {
  it("match the values documented in design decision 10", () => {
    expect(defaultSettings()).toEqual({
      odometerJumpCeilingPerDay: 1000,
      duplicateSessionStartToleranceMinutes: 30,
      duplicateSessionEnergyTolerancePercent: 2,
      batteryAboveChargerTolerancePercent: 2,
      capacityMinSocChangePoints: 30,
      capacityEstimatesForCorrection: 5,
      efficiencyMinWindowDistance: 50,
      cellSpreadSocTolerancePoints: 10,
      projectionMinPoints: 4,
      dueSoonDistance: 1000,
      dueSoonDays: 30,
      staleOdometerDays: 14,
      dueEstimateMinReadings: 3,
      dueEstimateWindowDays: 30,
    });
  });

  it("every default passes its own validation and has a description", () => {
    for (const key of SETTING_KEYS) {
      const def = SETTING_DEFINITIONS[key];
      expect(def.schema.safeParse(def.default).success, key).toBe(true);
      expect(def.description.length, key).toBeGreaterThan(10);
    }
  });
});

describe("settings service", () => {
  it("loads defaults when nothing has been changed", async () => {
    const service = createSettingsService(fakeRepository());
    expect(await service.getAll()).toEqual(defaultSettings());
    expect(await service.get("projectionMinPoints")).toBe(4);
  });

  it("applies a changed value", async () => {
    const service = createSettingsService(fakeRepository());
    await service.set("dueSoonDistance", 1500);
    expect(await service.get("dueSoonDistance")).toBe(1500);
    expect((await service.getAll()).dueSoonDays).toBe(30);
  });

  it("rejects an invalid value and stores nothing", async () => {
    const repo = fakeRepository();
    const service = createSettingsService(repo);

    await expect(service.set("projectionMinPoints", 1)).rejects.toBeInstanceOf(InvalidSettingError);
    await expect(service.set("capacityMinSocChangePoints", 150)).rejects.toBeInstanceOf(InvalidSettingError);
    await expect(service.set("dueSoonDays", 2.5)).rejects.toBeInstanceOf(InvalidSettingError);
    await expect(service.set("dueSoonDays", "soon")).rejects.toBeInstanceOf(InvalidSettingError);
    await expect(service.set("doesNotExist", 1)).rejects.toBeInstanceOf(InvalidSettingError);

    expect(repo.store).toEqual({});
    expect(await service.get("projectionMinPoints")).toBe(4);
  });

  it("returns a setting to its default", async () => {
    const service = createSettingsService(fakeRepository());
    await service.set("staleOdometerDays", 7);
    expect(await service.reset("staleOdometerDays")).toBe(14);
    expect(await service.get("staleOdometerDays")).toBe(14);
  });

  it("falls back to the default when a stored value no longer validates", async () => {
    const service = createSettingsService(fakeRepository({ projectionMinPoints: "not a number" }));
    expect(await service.get("projectionMinPoints")).toBe(4);
  });

  it("ignores stored keys it does not know", async () => {
    const service = createSettingsService(fakeRepository({ retiredSetting: "9" }));
    expect(await service.getAll()).toEqual(defaultSettings());
  });
});
