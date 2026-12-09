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
  NotFoundError,
  OriginOwnedError,
  ValidationError,
  removeOriginReading,
  upsertOriginReading,
  type Vehicle,
} from "../../src/core/index.js";
import { closeTestApps, registerVehicle, stored, testApp } from "../helpers.js";

afterEach(closeTestApps);

const at = (iso: string) => `${iso}T08:00:00Z`;

describe("odometer readings (2.2)", () => {
  it("stores a weekly reading in the vehicle's unit", async () => {
    const app = await testApp();
    const vehicle = await registerVehicle(app);
    const reading = stored(await app.odometer.record(vehicle.id, { recordedAt: at("2026-03-02"), value: 12430 }));

    expect(reading).toMatchObject({
      vehicleId: vehicle.id,
      value: 12430,
      socPercent: null,
      origin: "manual",
      originId: null,
      confirmedDespiteWarning: false,
      recordedAt: "2026-03-02T08:00:00.000Z",
    });
  });

  it("lists history in chronological order whatever the entry order", async () => {
    const app = await testApp();
    const vehicle = await registerVehicle(app);
    stored(await app.odometer.record(vehicle.id, { recordedAt: at("2026-03-09"), value: 12800 }));
    stored(await app.odometer.record(vehicle.id, { recordedAt: at("2026-03-02"), value: 12430 }));
    stored(await app.odometer.record(vehicle.id, { recordedAt: at("2026-03-16"), value: 13100 }));

    const history = await app.odometer.history(vehicle.id);
    expect(history.map((r) => r.value)).toEqual([12430, 12800, 13100]);
    expect((await app.odometer.latest(vehicle.id))?.value).toBe(13100);
  });

  it("normalises timestamps with an offset to UTC", async () => {
    const app = await testApp();
    const vehicle = await registerVehicle(app);
    const reading = stored(
      await app.odometer.record(vehicle.id, { recordedAt: "2026-03-02T13:30:00+05:30", value: 12430 }),
    );
    expect(reading.recordedAt).toBe("2026-03-02T08:00:00.000Z");
  });

  it("keeps an optional state of charge on the reading", async () => {
    const app = await testApp();
    const vehicle = await registerVehicle(app);
    const reading = stored(
      await app.odometer.record(vehicle.id, { recordedAt: at("2026-03-02"), value: 12430, socPercent: 70 }),
    );
    expect(reading.socPercent).toBe(70);
  });

  it("rejects an out-of-range state of charge", async () => {
    const app = await testApp();
    const vehicle = await registerVehicle(app);
    for (const socPercent of [120, -1, 70.5]) {
      await expect(
        app.odometer.record(vehicle.id, { recordedAt: at("2026-03-02"), value: 12430, socPercent }),
      ).rejects.toBeInstanceOf(ValidationError);
    }
    expect(await app.odometer.history(vehicle.id)).toHaveLength(0);
  });

  it("rejects fractional, negative and missing values and bad timestamps", async () => {
    const app = await testApp();
    const vehicle = await registerVehicle(app);
    const bad = [
      { recordedAt: at("2026-03-02"), value: 12430.5 },
      { recordedAt: at("2026-03-02"), value: -1 },
      { recordedAt: at("2026-03-02") },
      { recordedAt: "yesterday", value: 100 },
      { value: 100 },
    ];
    for (const input of bad) {
      await expect(app.odometer.record(vehicle.id, input as never)).rejects.toBeInstanceOf(ValidationError);
    }
  });

  it("reports an unknown vehicle", async () => {
    const app = await testApp();
    await expect(app.odometer.record("nope", { recordedAt: at("2026-03-02"), value: 1 })).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });
});

describe("readings owned by other records (2.2a)", () => {
  async function upsert(
    app: Awaited<ReturnType<typeof testApp>>,
    vehicle: Vehicle,
    origin: "service" | "charging_session",
    originId: string,
    value: number,
    recordedAt = at("2026-03-02"),
  ) {
    const settings = await app.settings.getAll();
    return app.uow.run((repos) =>
      upsertOriginReading(
        { repos, settings, newId: () => `r-${originId}-${value}`, now: () => "2026-03-01T00:00:00.000Z" },
        vehicle,
        origin,
        originId,
        { recordedAt, value, socPercent: null },
        {},
      ),
    );
  }

  it("adds a reading tagged with its origin and linked to the owning record", async () => {
    const app = await testApp();
    const vehicle = await registerVehicle(app);
    const reading = stored(await upsert(app, vehicle, "service", "svc-1", 10000));

    expect(reading).toMatchObject({ origin: "service", originId: "svc-1", value: 10000 });
    expect(await app.odometer.history(vehicle.id)).toHaveLength(1);
  });

  it("updates the one reading when the owning record changes, leaving no duplicate", async () => {
    const app = await testApp();
    const vehicle = await registerVehicle(app);
    const first = stored(await upsert(app, vehicle, "service", "svc-1", 10000));
    const second = stored(await upsert(app, vehicle, "service", "svc-1", 10050));

    expect(second.id).toBe(first.id);
    expect(second.createdAt).toBe(first.createdAt);
    const history = await app.odometer.history(vehicle.id);
    expect(history).toHaveLength(1);
    expect(history[0]?.value).toBe(10050);
  });

  it("applies the same ordering and jump checks as a manual reading", async () => {
    const app = await testApp();
    const vehicle = await registerVehicle(app);
    stored(await app.odometer.record(vehicle.id, { recordedAt: at("2026-03-01"), value: 12000 }));

    const result = await upsert(app, vehicle, "charging_session", "chg-1", 9000, at("2026-03-05"));
    expect(result.status).toBe("needs_confirmation");
    expect(await app.odometer.history(vehicle.id)).toHaveLength(1);
  });

  it("keeps separate readings for separate owners at the same moment", async () => {
    const app = await testApp();
    const vehicle = await registerVehicle(app);
    stored(await upsert(app, vehicle, "service", "svc-1", 10000));
    stored(await upsert(app, vehicle, "charging_session", "chg-1", 10000));
    expect(await app.odometer.history(vehicle.id)).toHaveLength(2);
  });

  it("refuses a second reading for the same owner at the database level", async () => {
    const app = await testApp();
    const vehicle = await registerVehicle(app);
    const reading = stored(await upsert(app, vehicle, "service", "svc-1", 10000));

    await expect(
      app.uow.run((repos) => repos.odometer.insert({ ...reading, id: "another-id" })),
    ).rejects.toThrow(/UNIQUE/i);
  });

  it("removes the reading when its owner is deleted", async () => {
    const app = await testApp();
    const vehicle = await registerVehicle(app);
    stored(await upsert(app, vehicle, "service", "svc-1", 10000));
    await app.uow.run((repos) => removeOriginReading(repos, "service", "svc-1"));
    expect(await app.odometer.history(vehicle.id)).toHaveLength(0);
  });
});

describe("correcting and removing manual readings (2.2b)", () => {
  it("corrects a typo and keeps the reading's identity", async () => {
    const app = await testApp();
    const vehicle = await registerVehicle(app);
    const typo = stored(await app.odometer.record(vehicle.id, { recordedAt: at("2026-03-02"), value: 12034 }));

    app.setNow("2026-03-03T00:00:00.000Z");
    const fixed = stored(await app.odometer.correct(typo.id, { value: 12430 }));

    expect(fixed).toMatchObject({ id: typo.id, value: 12430, createdAt: typo.createdAt });
    expect(fixed.updatedAt).toBe("2026-03-03T00:00:00.000Z");
    expect((await app.odometer.history(vehicle.id)).map((r) => r.value)).toEqual([12430]);
  });

  it("can correct the time and the state of charge, and clear the state of charge", async () => {
    const app = await testApp();
    const vehicle = await registerVehicle(app);
    const reading = stored(
      await app.odometer.record(vehicle.id, { recordedAt: at("2026-03-02"), value: 12430, socPercent: 70 }),
    );
    const moved = stored(await app.odometer.correct(reading.id, { recordedAt: at("2026-03-03"), socPercent: null }));
    expect(moved.recordedAt).toBe("2026-03-03T08:00:00.000Z");
    expect(moved.socPercent).toBeNull();
  });

  it("re-runs the checks when correcting, ignoring the reading itself", async () => {
    const app = await testApp();
    const vehicle = await registerVehicle(app);
    stored(await app.odometer.record(vehicle.id, { recordedAt: at("2026-03-01"), value: 12000 }));
    const second = stored(await app.odometer.record(vehicle.id, { recordedAt: at("2026-03-08"), value: 12400 }));

    // Moving the reading to a still-valid value is fine: it is not compared with its old self.
    stored(await app.odometer.correct(second.id, { value: 12420 }));

    const result = await app.odometer.correct(second.id, { value: 11000 });
    expect(result.status).toBe("needs_confirmation");
    expect((await app.odometer.history(vehicle.id)).at(-1)?.value).toBe(12420);
  });

  it("deletes a manual reading", async () => {
    const app = await testApp();
    const vehicle = await registerVehicle(app);
    const reading = stored(await app.odometer.record(vehicle.id, { recordedAt: at("2026-03-02"), value: 12430 }));
    await app.odometer.remove(reading.id);
    expect(await app.odometer.history(vehicle.id)).toEqual([]);
  });

  it("directs the owner to the owning record for readings it owns", async () => {
    const app = await testApp();
    const vehicle = await registerVehicle(app);
    const settings = await app.settings.getAll();
    const owned = stored(
      await app.uow.run((repos) =>
        upsertOriginReading(
          { repos, settings, newId: () => "owned-1", now: () => "2026-03-01T00:00:00.000Z" },
          vehicle,
          "service",
          "svc-1",
          { recordedAt: at("2026-03-02"), value: 10000, socPercent: null },
          {},
        ),
      ),
    );

    const removal = await app.odometer.remove(owned.id).catch((e: unknown) => e);
    expect(removal).toBeInstanceOf(OriginOwnedError);
    expect((removal as Error).message).toMatch(/service record/);
    await expect(app.odometer.correct(owned.id, { value: 1 })).rejects.toBeInstanceOf(OriginOwnedError);
    expect(await app.odometer.history(vehicle.id)).toHaveLength(1);
  });

  it("reports an unknown reading", async () => {
    const app = await testApp();
    await expect(app.odometer.remove("nope")).rejects.toBeInstanceOf(NotFoundError);
    await expect(app.odometer.correct("nope", { value: 1 })).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe("ordering check by timestamp (2.3)", () => {
  async function withReadings() {
    const app = await testApp();
    const vehicle = await registerVehicle(app);
    stored(await app.odometer.record(vehicle.id, { recordedAt: at("2026-01-01"), value: 10000 }));
    stored(await app.odometer.record(vehicle.id, { recordedAt: at("2026-02-01"), value: 11500 }));
    return { app, vehicle };
  }

  it("warns about a value lower than the reading before it and stores nothing yet", async () => {
    const { app, vehicle } = await withReadings();
    const result = await app.odometer.record(vehicle.id, { recordedAt: at("2026-01-15"), value: 9800 });

    expect(result.status).toBe("needs_confirmation");
    if (result.status === "needs_confirmation") {
      expect(result.warnings.map((w) => w.code)).toEqual(["odometer_lower_than_previous"]);
      expect(result.warnings[0]?.message).toMatch(/10000 on 2026-01-01/);
    }
    expect(await app.odometer.history(vehicle.id)).toHaveLength(2);
  });

  it("stores the reading once the owner confirms, and marks it as confirmed", async () => {
    const { app, vehicle } = await withReadings();
    const reading = stored(
      await app.odometer.record(vehicle.id, { recordedAt: at("2026-01-15"), value: 9800 }, { confirm: true }),
    );
    expect(reading.confirmedDespiteWarning).toBe(true);
    expect(await app.odometer.history(vehicle.id)).toHaveLength(3);
  });

  it("accepts a back-filled reading between its neighbours without a warning", async () => {
    const { app, vehicle } = await withReadings();
    const reading = stored(await app.odometer.record(vehicle.id, { recordedAt: at("2026-01-15"), value: 10600 }));
    expect(reading.confirmedDespiteWarning).toBe(false);
  });

  it("warns about a back-filled value higher than the reading after it", async () => {
    const { app, vehicle } = await withReadings();
    const result = await app.odometer.record(vehicle.id, { recordedAt: at("2026-01-15"), value: 12000 });

    expect(result.status).toBe("needs_confirmation");
    if (result.status === "needs_confirmation") {
      expect(result.warnings.map((w) => w.code)).toEqual(["odometer_higher_than_next"]);
      expect(result.warnings[0]?.details).toMatchObject({ neighbour: "next", neighbourValue: 11500 });
    }
  });

  it("accepts an equal value and a reading after the latest one", async () => {
    const { app, vehicle } = await withReadings();
    stored(await app.odometer.record(vehicle.id, { recordedAt: at("2026-02-08"), value: 11500 }));
    stored(await app.odometer.record(vehicle.id, { recordedAt: at("2026-02-15"), value: 11900 }));
  });
});

describe("implausible jump warning (2.3a)", () => {
  it("catches an extra digit", async () => {
    const app = await testApp();
    const vehicle = await registerVehicle(app);
    stored(await app.odometer.record(vehicle.id, { recordedAt: at("2026-03-02"), value: 12430 }));

    const result = await app.odometer.record(vehicle.id, { recordedAt: at("2026-03-09"), value: 124300 });
    expect(result.status).toBe("needs_confirmation");
    if (result.status === "needs_confirmation") {
      expect(result.warnings.map((w) => w.code)).toEqual(["odometer_jump_from_previous"]);
      expect(result.warnings[0]?.message).toMatch(/more than 1000 per day/);
    }
    expect(await app.odometer.history(vehicle.id)).toHaveLength(1);
  });

  it("does not warn about a long road trip", async () => {
    const app = await testApp();
    const vehicle = await registerVehicle(app);
    stored(await app.odometer.record(vehicle.id, { recordedAt: at("2026-03-02"), value: 12430 }));
    const trip = stored(await app.odometer.record(vehicle.id, { recordedAt: at("2026-03-09"), value: 13900 }));
    expect(trip.confirmedDespiteWarning).toBe(false);
  });

  it("stores a warned reading after confirmation and keeps it marked", async () => {
    const app = await testApp();
    const vehicle = await registerVehicle(app);
    stored(await app.odometer.record(vehicle.id, { recordedAt: at("2026-03-02"), value: 12430 }));

    const confirmed = stored(
      await app.odometer.record(vehicle.id, { recordedAt: at("2026-03-09"), value: 124300 }, { confirm: true }),
    );
    expect(confirmed.confirmedDespiteWarning).toBe(true);
    expect((await app.odometer.history(vehicle.id)).at(-1)?.confirmedDespiteWarning).toBe(true);
  });

  it("measures a back-filled jump against the reading that follows it and names that neighbour", async () => {
    const app = await testApp();
    const vehicle = await registerVehicle(app);
    stored(await app.odometer.record(vehicle.id, { recordedAt: at("2026-01-01"), value: 10000 }));
    // An earlier typo that the owner confirmed at the time.
    stored(await app.odometer.record(vehicle.id, { recordedAt: at("2026-01-03"), value: 60000 }, { confirm: true }));

    const result = await app.odometer.record(vehicle.id, { recordedAt: at("2026-01-02"), value: 10100 });
    expect(result.status).toBe("needs_confirmation");
    if (result.status === "needs_confirmation") {
      expect(result.warnings.map((w) => w.code)).toEqual(["odometer_jump_to_next"]);
      expect(result.warnings[0]?.details).toMatchObject({ neighbour: "next", neighbourValue: 60000 });
    }
  });

  it("uses the configurable ceiling", async () => {
    const app = await testApp();
    const vehicle = await registerVehicle(app);
    stored(await app.odometer.record(vehicle.id, { recordedAt: at("2026-03-02"), value: 12430 }));

    await app.settings.set("odometerJumpCeilingPerDay", 100);
    const result = await app.odometer.record(vehicle.id, { recordedAt: at("2026-03-09"), value: 13900 });
    expect(result.status).toBe("needs_confirmation");
  });

  it("treats readings at the same moment as an hour apart so a big difference still warns", async () => {
    const app = await testApp();
    const vehicle = await registerVehicle(app);
    stored(await app.odometer.record(vehicle.id, { recordedAt: at("2026-03-02"), value: 12430 }));

    const result = await app.odometer.record(vehicle.id, { recordedAt: at("2026-03-02"), value: 12630 });
    expect(result.status).toBe("needs_confirmation");
  });

  it("does not raise both an order warning and a jump warning for the same neighbour", async () => {
    const app = await testApp();
    const vehicle = await registerVehicle(app);
    stored(await app.odometer.record(vehicle.id, { recordedAt: at("2026-03-02"), value: 12430 }));

    const result = await app.odometer.record(vehicle.id, { recordedAt: at("2026-03-03"), value: 100 });
    expect(result.status).toBe("needs_confirmation");
    if (result.status === "needs_confirmation") {
      expect(result.warnings.map((w) => w.code)).toEqual(["odometer_lower_than_previous"]);
    }
  });
});
