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

import { afterEach, describe, expect, it } from "vitest";
import {
  ConflictError,
  NotFoundError,
  RecordsClosedError,
  ValidationError,
  type ChargingSessionInput,
} from "../../src/core/index.js";
import type { App } from "../../src/app.js";
import { closeTestApps, registerVehicle, stored, testApp } from "../helpers.js";

afterEach(closeTestApps);

const complete: ChargingSessionInput = {
  startedAt: "2026-03-02T18:00:00Z",
  durationMinutes: 45,
  chargerEnergyKwh: 38.5,
  batteryEnergyKwh: 37.9,
  odometer: 12430,
  category: "public",
  chargingType: "DC",
};

function record(app: App, vehicleId: string, overrides: Partial<ChargingSessionInput> = {}, confirm = false) {
  return app.charging.record(vehicleId, { ...complete, ...overrides }, { confirm });
}

async function setup() {
  const app = await testApp();
  const vehicle = await registerVehicle(app);
  return { app, vehicle };
}

async function issuesOf(promise: Promise<unknown>) {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(ValidationError);
  return (error as ValidationError).issues;
}

function codes(result: { status: string; warnings?: { code: string }[] }) {
  return result.status === "needs_confirmation" ? result.warnings!.map((w) => w.code) : [];
}

describe("charging session storage (3.1)", () => {
  it("stores a complete session linked to the vehicle", async () => {
    const { app, vehicle } = await setup();
    const session = stored(await record(app, vehicle.id));

    expect(session).toMatchObject({
      vehicleId: vehicle.id,
      startedAt: "2026-03-02T18:00:00.000Z",
      durationMinutes: 45,
      chargerEnergyWh: 38500,
      batteryEnergyWh: 37900,
      odometer: 12430,
      category: "public",
      chargingType: "DC",
      sourceId: null,
      sourceName: null,
      costMinor: null,
      currency: null,
      peakPowerW: null,
      startSocPercent: null,
      endSocPercent: null,
      temperatureC: null,
      confirmedDespiteWarning: false,
    });
    expect(await app.charging.get(session.id)).toEqual(session);
  });

  it("creates the odometer reading it owns, timestamped at the session start", async () => {
    const { app, vehicle } = await setup();
    const session = stored(await record(app, vehicle.id));

    const history = await app.odometer.history(vehicle.id);
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({
      value: 12430,
      origin: "charging_session",
      originId: session.id,
      recordedAt: "2026-03-02T18:00:00.000Z",
    });
  });

  it("accepts a minimal entry with only the required fields", async () => {
    const { app, vehicle } = await setup();
    const session = stored(await record(app, vehicle.id));
    expect(session.costMinor).toBeNull();
    expect(session.peakPowerW).toBeNull();
  });

  it("rejects a session missing required fields and names every one", async () => {
    const { app, vehicle } = await setup();
    const issues = await issuesOf(
      app.charging.record(vehicle.id, { startedAt: "2026-03-02T18:00:00Z", durationMinutes: 45 } as never),
    );
    expect(issues.map((i) => i.field).sort()).toEqual([
      "category",
      "chargerEnergyKwh",
      "chargingType",
      "odometer",
    ]);
    expect(await app.charging.list(vehicle.id)).toEqual([]);
  });

  it("rejects a session dated after a sold vehicle's closing date and stores nothing", async () => {
    const { app, vehicle } = await setup();
    stored(await app.vehicles.close(vehicle.id, { status: "sold", date: "2026-03-01" }));

    await expect(record(app, vehicle.id)).rejects.toBeInstanceOf(RecordsClosedError);
    expect(await app.charging.list(vehicle.id)).toEqual([]);
    expect(await app.odometer.history(vehicle.id)).toEqual([]);
  });

  it("reports an unknown vehicle", async () => {
    const { app } = await setup();
    await expect(record(app, "nope")).rejects.toBeInstanceOf(NotFoundError);
  });

  it("applies the odometer checks to the session's reading and stores neither session nor reading until confirmed", async () => {
    const { app, vehicle } = await setup();
    stored(await app.odometer.record(vehicle.id, { recordedAt: "2026-03-01T08:00:00Z", value: 20000 }));

    const result = await record(app, vehicle.id, { odometer: 12430 });
    expect(codes(result)).toEqual(["odometer_lower_than_previous"]);
    expect(await app.charging.list(vehicle.id)).toEqual([]);
    expect(await app.odometer.history(vehicle.id)).toHaveLength(1);

    const confirmed = stored(await record(app, vehicle.id, { odometer: 12430 }, true));
    expect(confirmed.confirmedDespiteWarning).toBe(true);
    const reading = (await app.odometer.history(vehicle.id)).find((r) => r.origin === "charging_session");
    expect(reading?.confirmedDespiteWarning).toBe(true);
  });
});

describe("optional details and absent values (3.2)", () => {
  it("stores optional details in storage units", async () => {
    const { app, vehicle } = await setup();
    const session = stored(
      await record(app, vehicle.id, {
        cost: { amount: 18500.5, currency: "lkr" },
        peakPowerKw: 62.5,
        startSocPercent: 25,
        endSocPercent: 100,
        temperatureC: 31.5,
      }),
    );
    expect(session).toMatchObject({
      costMinor: 1850050,
      currency: "LKR",
      peakPowerW: 62500,
      startSocPercent: 25,
      endSocPercent: 100,
      temperatureC: 31.5,
    });
  });

  it("keeps a missing cost and a missing state of charge absent, never zero", async () => {
    const { app, vehicle } = await setup();
    const session = stored(await record(app, vehicle.id));
    expect(session.costMinor).toBeNull();
    expect(session.startSocPercent).toBeNull();
    expect(session.endSocPercent).toBeNull();
  });

  it("accepts a cost of zero only when it is entered", async () => {
    const { app, vehicle } = await setup();
    const free = stored(await record(app, vehicle.id, { cost: { amount: 0, currency: "LKR" } }));
    expect(free.costMinor).toBe(0);
  });

  it("rejects an out-of-range state of charge and says which field", async () => {
    const { app, vehicle } = await setup();
    const issues = await issuesOf(record(app, vehicle.id, { endSocPercent: 110 }));
    expect(issues[0]).toMatchObject({ field: "endSocPercent" });
    expect(await app.charging.list(vehicle.id)).toEqual([]);
    await expect(record(app, vehicle.id, { startSocPercent: -5 })).rejects.toBeInstanceOf(ValidationError);
  });

  it("rejects a malformed currency, a negative cost and an impossible duration", async () => {
    const { app, vehicle } = await setup();
    await expect(record(app, vehicle.id, { cost: { amount: 10, currency: "RUPEES" } })).rejects.toBeInstanceOf(
      ValidationError,
    );
    await expect(record(app, vehicle.id, { cost: { amount: -1, currency: "LKR" } })).rejects.toBeInstanceOf(
      ValidationError,
    );
    await expect(record(app, vehicle.id, { durationMinutes: 0 })).rejects.toBeInstanceOf(ValidationError);
  });
});

describe("state of charge order warning (3.2a)", () => {
  it("warns when the end is below the start and stores nothing yet", async () => {
    const { app, vehicle } = await setup();
    const result = await record(app, vehicle.id, { startSocPercent: 80, endSocPercent: 25 });

    expect(codes(result)).toEqual(["soc_end_below_start"]);
    expect(await app.charging.list(vehicle.id)).toEqual([]);
  });

  it("stores the session after the owner confirms", async () => {
    const { app, vehicle } = await setup();
    const session = stored(await record(app, vehicle.id, { startSocPercent: 80, endSocPercent: 25 }, true));
    expect(session.confirmedDespiteWarning).toBe(true);
    expect(session).toMatchObject({ startSocPercent: 80, endSocPercent: 25 });
  });

  it("stores a session with equal start and end without a warning", async () => {
    const { app, vehicle } = await setup();
    const session = stored(await record(app, vehicle.id, { startSocPercent: 60, endSocPercent: 60 }));
    expect(session.confirmedDespiteWarning).toBe(false);
  });

  it("skips the order check when only one value is entered", async () => {
    const { app, vehicle } = await setup();
    stored(await record(app, vehicle.id, { startSocPercent: 80 }));
    stored(
      await record(app, vehicle.id, { startedAt: "2026-03-05T18:00:00Z", odometer: 12700, endSocPercent: 20 }),
    );
  });
});

describe("both energy figures (3.3)", () => {
  it("rejects a session missing the charger's energy, and one with no way to know the energy into the battery", async () => {
    const { app, vehicle } = await setup();
    const noCharger = { ...complete } as Partial<ChargingSessionInput>;
    delete noCharger.chargerEnergyKwh;
    const noBattery = { ...complete } as Partial<ChargingSessionInput>;
    delete noBattery.batteryEnergyKwh;

    expect((await issuesOf(app.charging.record(vehicle.id, noCharger as never))).map((i) => i.field)).toEqual([
      "chargerEnergyKwh",
    ]);
    // No energy into the battery and no battery levels to work it out from.
    expect((await issuesOf(app.charging.record(vehicle.id, noBattery as never))).map((i) => i.field)).toEqual([
      "startSocPercent",
      "endSocPercent",
    ]);
  });

  it("accepts zero only when it is entered explicitly", async () => {
    const { app, vehicle } = await setup();
    const session = stored(await record(app, vehicle.id, { chargerEnergyKwh: 0, batteryEnergyKwh: 0 }));
    expect(session).toMatchObject({ chargerEnergyWh: 0, batteryEnergyWh: 0 });
  });

  it("stores a plausible loss without a warning", async () => {
    const { app, vehicle } = await setup();
    const session = stored(await record(app, vehicle.id, { chargerEnergyKwh: 40, batteryEnergyKwh: 36 }));
    expect(session.confirmedDespiteWarning).toBe(false);
  });

  it("warns when battery-side energy exceeds charger-side energy beyond the tolerance", async () => {
    const { app, vehicle } = await setup();
    const result = await record(app, vehicle.id, { chargerEnergyKwh: 38.5, batteryEnergyKwh: 42 });
    expect(codes(result)).toEqual(["battery_energy_above_charger"]);
    expect(await app.charging.list(vehicle.id)).toEqual([]);

    const confirmed = stored(await record(app, vehicle.id, { chargerEnergyKwh: 38.5, batteryEnergyKwh: 42 }, true));
    expect(confirmed.confirmedDespiteWarning).toBe(true);
  });

  it("tolerates rounding noise within the configured percentage", async () => {
    const { app, vehicle } = await setup();
    // 39.0 is about 1.3% above 38.5, inside the default 2% tolerance.
    stored(await record(app, vehicle.id, { chargerEnergyKwh: 38.5, batteryEnergyKwh: 39.0 }));

    await app.settings.set("batteryAboveChargerTolerancePercent", 0);
    const result = await record(app, vehicle.id, {
      startedAt: "2026-03-05T18:00:00Z",
      odometer: 12700,
      chargerEnergyKwh: 38.5,
      batteryEnergyKwh: 39.0,
    });
    expect(codes(result)).toEqual(["battery_energy_above_charger"]);
  });

  it("combines the session's warnings with its odometer warnings in one confirmation", async () => {
    const { app, vehicle } = await setup();
    stored(await app.odometer.record(vehicle.id, { recordedAt: "2026-03-01T08:00:00Z", value: 20000 }));
    const result = await record(app, vehicle.id, { startSocPercent: 80, endSocPercent: 25, odometer: 12430 });
    expect(codes(result).sort()).toEqual(["odometer_lower_than_previous", "soc_end_below_start"]);
  });
});

describe("named charging sources (3.3a)", () => {
  it("creates a source from the session's own category and type when the name is new", async () => {
    const { app, vehicle } = await setup();
    const session = stored(
      await record(app, vehicle.id, { sourceName: "Home wallbox", category: "home", chargingType: "AC" }),
    );

    expect(session.sourceName).toBe("Home wallbox");
    const sources = await app.charging.sources.list();
    expect(sources).toHaveLength(1);
    expect(sources[0]).toMatchObject({ name: "Home wallbox", category: "home", defaultType: "AC" });
    expect(session.sourceId).toBe(sources[0]?.id);
  });

  it("prefills category and type from an existing source", async () => {
    const { app, vehicle } = await setup();
    stored(await record(app, vehicle.id, { sourceName: "Home wallbox", category: "home", chargingType: "AC" }));

    const next = stored(
      await app.charging.record(vehicle.id, {
        ...complete,
        startedAt: "2026-03-05T18:00:00Z",
        odometer: 12700,
        sourceName: "Home wallbox",
        category: undefined,
        chargingType: undefined,
      }),
    );
    expect(next).toMatchObject({ category: "home", chargingType: "AC", sourceName: "Home wallbox" });
  });

  it("lets the session override the source's defaults", async () => {
    const { app, vehicle } = await setup();
    stored(await record(app, vehicle.id, { sourceName: "Home wallbox", category: "home", chargingType: "AC" }));
    const next = stored(
      await record(app, vehicle.id, {
        startedAt: "2026-03-05T18:00:00Z",
        odometer: 12700,
        sourceName: "Home wallbox",
        chargingType: "DC",
      }),
    );
    expect(next.chargingType).toBe("DC");
    expect(next.category).toBe("public");
  });

  it("reuses a source whatever the letter case, without creating a second one", async () => {
    const { app, vehicle } = await setup();
    stored(await record(app, vehicle.id, { sourceName: "Home wallbox" }));
    stored(await record(app, vehicle.id, { sourceName: "  HOME WALLBOX ", startedAt: "2026-03-05T18:00:00Z", odometer: 12700 }));
    expect(await app.charging.sources.list()).toHaveLength(1);
  });

  it("stores a session at a charger with no named source", async () => {
    const { app, vehicle } = await setup();
    const session = stored(await record(app, vehicle.id));
    expect(session.sourceId).toBeNull();
    expect(await app.charging.sources.list()).toEqual([]);
  });

  it("still requires category and type when a new source supplies neither", async () => {
    const { app, vehicle } = await setup();
    const issues = await issuesOf(
      app.charging.record(vehicle.id, {
        ...complete,
        sourceName: "Network X",
        category: undefined,
        chargingType: undefined,
      }),
    );
    expect(issues.map((i) => i.field).sort()).toEqual(["category", "chargingType"]);
  });

  it("does not create the source until a warned session is confirmed", async () => {
    const { app, vehicle } = await setup();
    const result = await record(app, vehicle.id, { sourceName: "Network X", startSocPercent: 80, endSocPercent: 20 });
    expect(result.status).toBe("needs_confirmation");
    expect(await app.charging.sources.list()).toEqual([]);

    stored(await record(app, vehicle.id, { sourceName: "Network X", startSocPercent: 80, endSocPercent: 20 }, true));
    expect(await app.charging.sources.list()).toHaveLength(1);
  });

  it("renames a source and every linked session shows the new name", async () => {
    const { app, vehicle } = await setup();
    const session = stored(await record(app, vehicle.id, { sourceName: "Network X" }));

    const renamed = await app.charging.sources.rename(session.sourceId!, "NetX Fast");
    expect(renamed.name).toBe("NetX Fast");
    expect((await app.charging.get(session.id)).sourceName).toBe("NetX Fast");
  });

  it("refuses a rename that clashes with another source, but allows a change of case", async () => {
    const { app, vehicle } = await setup();
    const a = stored(await record(app, vehicle.id, { sourceName: "Network X" }));
    stored(await record(app, vehicle.id, { sourceName: "Home wallbox", startedAt: "2026-03-05T18:00:00Z", odometer: 12700 }));

    await expect(app.charging.sources.rename(a.sourceId!, "home WALLBOX")).rejects.toBeInstanceOf(ConflictError);
    expect((await app.charging.sources.rename(a.sourceId!, "NETWORK X")).name).toBe("NETWORK X");
    await expect(app.charging.sources.rename("nope", "Anything")).rejects.toBeInstanceOf(NotFoundError);
  });

  it("suggests matching sources as the owner types, best matches first", async () => {
    const { app, vehicle } = await setup();
    stored(await record(app, vehicle.id, { sourceName: "Home wallbox" }));
    stored(await record(app, vehicle.id, { sourceName: "Highway hub", startedAt: "2026-03-05T18:00:00Z", odometer: 12700 }));
    stored(await record(app, vehicle.id, { sourceName: "Mall charger", startedAt: "2026-03-08T18:00:00Z", odometer: 12900 }));

    expect((await app.charging.sources.suggest("ho")).map((s) => s.name)).toEqual(["Home wallbox"]);
    expect((await app.charging.sources.suggest("hub")).map((s) => s.name)).toEqual(["Highway hub"]);
    expect((await app.charging.sources.suggest("")).map((s) => s.name)).toHaveLength(3);
    expect(await app.charging.sources.suggest("zzz")).toEqual([]);
  });
});

describe("listing and filtering (3.4)", () => {
  async function withSessions() {
    const { app, vehicle } = await setup();
    stored(
      await record(app, vehicle.id, {
        sourceName: "Home wallbox",
        category: "home",
        chargingType: "AC",
        startedAt: "2026-03-01T20:00:00Z",
        odometer: 12000,
      }),
    );
    stored(
      await record(app, vehicle.id, {
        sourceName: "Network X",
        category: "public",
        chargingType: "DC",
        startedAt: "2026-03-10T12:00:00Z",
        odometer: 12500,
      }),
    );
    stored(
      await record(app, vehicle.id, {
        category: "public",
        chargingType: "AC",
        startedAt: "2026-03-20T09:00:00Z",
        odometer: 13000,
      }),
    );
    return { app, vehicle };
  }

  it("lists one vehicle's sessions, newest first", async () => {
    const { app, vehicle } = await withSessions();
    const other = await registerVehicle(app, { name: "Second car" });
    stored(await record(app, other.id, { startedAt: "2026-03-15T09:00:00Z", odometer: 500 }));

    expect((await app.charging.list(vehicle.id)).map((s) => s.odometer)).toEqual([13000, 12500, 12000]);
    expect(await app.charging.list(other.id)).toHaveLength(1);
  });

  it("filters by date range", async () => {
    const { app, vehicle } = await withSessions();
    const found = await app.charging.list(vehicle.id, { from: "2026-03-05T00:00:00Z", to: "2026-03-15T00:00:00Z" });
    expect(found.map((s) => s.odometer)).toEqual([12500]);
  });

  it("filters by named source", async () => {
    const { app, vehicle } = await withSessions();
    expect((await app.charging.list(vehicle.id, { sourceName: "Home wallbox" })).map((s) => s.odometer)).toEqual([12000]);
    expect((await app.charging.list(vehicle.id, { sourceName: "home WALLBOX" })).map((s) => s.odometer)).toEqual([12000]);
    expect(await app.charging.list(vehicle.id, { sourceName: "No such source" })).toEqual([]);
  });

  it("filters by category and by type", async () => {
    const { app, vehicle } = await withSessions();
    expect((await app.charging.list(vehicle.id, { category: "public" })).map((s) => s.odometer)).toEqual([13000, 12500]);
    expect((await app.charging.list(vehicle.id, { chargingType: "DC" })).map((s) => s.odometer)).toEqual([12500]);
    expect(
      (await app.charging.list(vehicle.id, { category: "public", chargingType: "AC" })).map((s) => s.odometer),
    ).toEqual([13000]);
  });

  it("reports an unknown vehicle", async () => {
    const { app } = await setup();
    await expect(app.charging.list("nope")).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe("editing and deleting (3.5)", () => {
  it("corrects the energy and shows the corrected value", async () => {
    const { app, vehicle } = await setup();
    const session = stored(await record(app, vehicle.id));

    const updated = stored(await app.charging.update(session.id, { batteryEnergyKwh: 36.2, chargerEnergyKwh: 38.9 }));
    expect(updated).toMatchObject({ batteryEnergyWh: 36200, chargerEnergyWh: 38900, id: session.id });
    expect(updated.createdAt).toBe(session.createdAt);
    expect((await app.charging.get(session.id)).batteryEnergyWh).toBe(36200);
  });

  it("corrects the odometer and the linked reading follows without a duplicate", async () => {
    const { app, vehicle } = await setup();
    const session = stored(await record(app, vehicle.id));

    stored(await app.charging.update(session.id, { odometer: 12500 }));
    const history = await app.odometer.history(vehicle.id);
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({ value: 12500, originId: session.id });
  });

  it("re-runs the odometer checks when the odometer is corrected", async () => {
    const { app, vehicle } = await setup();
    stored(await app.odometer.record(vehicle.id, { recordedAt: "2026-02-01T08:00:00Z", value: 12000 }));
    const session = stored(await record(app, vehicle.id));

    const result = await app.charging.update(session.id, { odometer: 9000 });
    expect(codes(result)).toEqual(["odometer_lower_than_previous"]);
    expect((await app.charging.get(session.id)).odometer).toBe(12430);
  });

  it("re-runs the other validations on edit", async () => {
    const { app, vehicle } = await setup();
    const session = stored(await record(app, vehicle.id, { startSocPercent: 20, endSocPercent: 80 }));

    expect(codes(await app.charging.update(session.id, { endSocPercent: 10 }))).toEqual(["soc_end_below_start"]);
    expect(codes(await app.charging.update(session.id, { batteryEnergyKwh: 50 }))).toEqual([
      "battery_energy_above_charger",
    ]);
    await expect(app.charging.update(session.id, { endSocPercent: 120 })).rejects.toBeInstanceOf(ValidationError);
    expect((await app.charging.get(session.id)).endSocPercent).toBe(80);
  });

  it("clears optional details and changes or removes the source", async () => {
    const { app, vehicle } = await setup();
    const session = stored(
      await record(app, vehicle.id, {
        cost: { amount: 100, currency: "LKR" },
        peakPowerKw: 50,
        sourceName: "Network X",
        startSocPercent: 20,
        endSocPercent: 80,
        temperatureC: 30,
      }),
    );

    const cleared = stored(
      await app.charging.update(session.id, {
        cost: null,
        peakPowerKw: null,
        startSocPercent: null,
        endSocPercent: null,
        temperatureC: null,
        sourceName: null,
      }),
    );
    expect(cleared).toMatchObject({
      costMinor: null,
      currency: null,
      peakPowerW: null,
      startSocPercent: null,
      endSocPercent: null,
      temperatureC: null,
      sourceId: null,
      sourceName: null,
    });

    const moved = stored(await app.charging.update(session.id, { sourceName: "Home wallbox" }));
    expect(moved.sourceName).toBe("Home wallbox");
  });

  it("does not treat a session as a duplicate of itself when it is edited", async () => {
    const { app, vehicle } = await setup();
    const session = stored(await record(app, vehicle.id));
    stored(await app.charging.update(session.id, { durationMinutes: 50 }));
  });

  it("deletes a session and the odometer reading it owns", async () => {
    const { app, vehicle } = await setup();
    const keep = stored(await record(app, vehicle.id, { startedAt: "2026-03-01T18:00:00Z", odometer: 12000 }));
    const gone = stored(await record(app, vehicle.id));

    await app.charging.delete(gone.id);

    await expect(app.charging.get(gone.id)).rejects.toBeInstanceOf(NotFoundError);
    const history = await app.odometer.history(vehicle.id);
    expect(history.map((r) => r.originId)).toEqual([keep.id]);
    expect((await app.charging.list(vehicle.id)).map((s) => s.id)).toEqual([keep.id]);
  });

  it("reports an unknown session on update and delete", async () => {
    const { app } = await setup();
    await expect(app.charging.update("nope", { durationMinutes: 5 })).rejects.toBeInstanceOf(NotFoundError);
    await expect(app.charging.delete("nope")).rejects.toBeInstanceOf(NotFoundError);
  });

  it("rejects unknown fields in an edit", async () => {
    const { app, vehicle } = await setup();
    const session = stored(await record(app, vehicle.id));
    await expect(app.charging.update(session.id, { vehicleId: "x" } as never)).rejects.toBeInstanceOf(ValidationError);
  });
});

describe("likely duplicate warning (3.6)", () => {
  it("warns about the same charge entered twice, then stores a separate session when confirmed", async () => {
    const { app, vehicle } = await setup();
    const first = stored(await record(app, vehicle.id, { startedAt: "2026-03-02T18:00:00Z" }));

    const result = await record(app, vehicle.id, { startedAt: "2026-03-02T18:05:00Z" });
    expect(codes(result)).toEqual(["possible_duplicate_session"]);
    if (result.status === "needs_confirmation") {
      expect(result.warnings[0]?.details).toMatchObject({ existingSessionId: first.id });
    }
    expect(await app.charging.list(vehicle.id)).toHaveLength(1);

    const second = stored(await record(app, vehicle.id, { startedAt: "2026-03-02T18:05:00Z" }, true));
    expect(second.id).not.toBe(first.id);
    expect(second.confirmedDespiteWarning).toBe(true);
    expect(await app.charging.list(vehicle.id)).toHaveLength(2);
  });

  it("does not warn about two genuine sessions hours apart", async () => {
    const { app, vehicle } = await setup();
    stored(await record(app, vehicle.id, { startedAt: "2026-03-02T08:00:00Z" }));
    stored(await record(app, vehicle.id, { startedAt: "2026-03-02T18:00:00Z" }));
  });

  it("does not warn when the energy differs beyond the tolerance", async () => {
    const { app, vehicle } = await setup();
    stored(await record(app, vehicle.id, { startedAt: "2026-03-02T18:00:00Z" }));
    stored(
      await record(app, vehicle.id, {
        startedAt: "2026-03-02T18:05:00Z",
        chargerEnergyKwh: 20,
        batteryEnergyKwh: 19.5,
      }),
    );
  });

  it("uses the configurable tolerances", async () => {
    const { app, vehicle } = await setup();
    stored(await record(app, vehicle.id, { startedAt: "2026-03-02T18:00:00Z" }));

    await app.settings.set("duplicateSessionStartToleranceMinutes", 5);
    stored(await record(app, vehicle.id, { startedAt: "2026-03-02T18:20:00Z" }));

    await app.settings.set("duplicateSessionStartToleranceMinutes", 30);
    await app.settings.set("duplicateSessionEnergyTolerancePercent", 0);
    stored(await record(app, vehicle.id, { startedAt: "2026-03-02T18:10:00Z", chargerEnergyKwh: 38.6 }));
  });

  it("ignores sessions of other vehicles", async () => {
    const { app, vehicle } = await setup();
    const other = await registerVehicle(app, { name: "Second car" });
    stored(await record(app, vehicle.id, { startedAt: "2026-03-02T18:00:00Z" }));
    stored(await record(app, other.id, { startedAt: "2026-03-02T18:05:00Z" }));
  });

  it("flags an edit that makes a session match another one", async () => {
    const { app, vehicle } = await setup();
    stored(await record(app, vehicle.id, { startedAt: "2026-03-02T18:00:00Z" }));
    const other = stored(await record(app, vehicle.id, { startedAt: "2026-03-02T08:00:00Z", odometer: 12400 }));

    const result = await app.charging.update(other.id, { startedAt: "2026-03-02T18:10:00Z" });
    expect(codes(result)).toContain("possible_duplicate_session");
  });
});
