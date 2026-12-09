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
  efficiencyLabel,
} from "../../src/core/index.js";
import { closeTestApps, registerVehicle, stored, testApp } from "../helpers.js";

afterEach(closeTestApps);

async function validationIssues(promise: Promise<unknown>) {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(ValidationError);
  return (error as ValidationError).issues;
}

describe("vehicle registration (2.1)", () => {
  it("registers an EV and makes it available", async () => {
    const app = await testApp();
    const vehicle = await registerVehicle(app);

    expect(vehicle).toMatchObject({
      name: "Family EV",
      make: "BYD",
      model: "Atto 3",
      year: 2024,
      powertrain: "EV",
      distanceUnit: "km",
      vin: null,
      ratedCapacityWh: null,
      status: "active",
      statusDate: null,
    });
    expect(await app.vehicles.get(vehicle.id)).toEqual(vehicle);
    expect(await app.vehicles.list()).toHaveLength(1);
  });

  it("stores an optional VIN and a rated capacity in watt-hours", async () => {
    const app = await testApp();
    const vehicle = await registerVehicle(app, { vin: "  LC0ABC123  ", ratedCapacityKwh: 51 });
    expect(vehicle.vin).toBe("LC0ABC123");
    expect(vehicle.ratedCapacityWh).toBe(51000);
  });

  it("defaults the distance unit to kilometres and accepts miles", async () => {
    const app = await testApp();
    expect((await registerVehicle(app)).distanceUnit).toBe("km");
    expect((await registerVehicle(app, { name: "US EV", distanceUnit: "mi" })).distanceUnit).toBe("mi");
  });

  it("rejects a vehicle without a name and says which field is missing", async () => {
    const app = await testApp();
    const issues = await validationIssues(registerVehicle(app, { name: undefined as unknown as string }));
    expect(issues.map((i) => i.field)).toContain("name");
    expect(await app.vehicles.list()).toHaveLength(0);
  });

  it("rejects a blank name", async () => {
    const app = await testApp();
    const issues = await validationIssues(registerVehicle(app, { name: "   " }));
    expect(issues).toEqual([{ field: "name", message: "name is required" }]);
  });

  it("reports every missing field at once", async () => {
    const app = await testApp();
    const issues = await validationIssues(app.vehicles.register({} as never));
    expect(issues.map((i) => i.field).sort()).toEqual(["make", "model", "name", "powertrain", "year"]);
  });

  it("rejects a powertrain other than EV and states that only EV is supported", async () => {
    const app = await testApp();
    const issues = await validationIssues(registerVehicle(app, { powertrain: "PHEV" }));
    expect(issues).toEqual([{ field: "powertrain", message: "only EV is supported" }]);
  });

  it("rejects an unknown distance unit and an implausible rated capacity", async () => {
    const app = await testApp();
    const unit = await validationIssues(registerVehicle(app, { distanceUnit: "m" as never }));
    expect(unit[0]?.field).toBe("distanceUnit");
    const capacity = await validationIssues(registerVehicle(app, { ratedCapacityKwh: -5 }));
    expect(capacity[0]?.field).toBe("ratedCapacityKwh");
  });

  it("reports an unknown vehicle", async () => {
    const app = await testApp();
    await expect(app.vehicles.get("nope")).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe("editing a vehicle (2.1a)", () => {
  it("corrects details without touching its records", async () => {
    const app = await testApp();
    const vehicle = await registerVehicle(app);
    await app.odometer.record(vehicle.id, { recordedAt: "2026-02-01T08:00:00Z", value: 12000 });

    app.setNow("2026-03-02T00:00:00.000Z");
    const updated = await app.vehicles.update(vehicle.id, { year: 2023, vin: "ABC123", ratedCapacityKwh: 60.48 });

    expect(updated).toMatchObject({ year: 2023, vin: "ABC123", ratedCapacityWh: 60480 });
    expect(updated.updatedAt).toBe("2026-03-02T00:00:00.000Z");
    expect(await app.odometer.history(vehicle.id)).toHaveLength(1);
  });

  it("can clear the VIN and the rated capacity", async () => {
    const app = await testApp();
    const vehicle = await registerVehicle(app, { vin: "ABC", ratedCapacityKwh: 51 });
    const updated = await app.vehicles.update(vehicle.id, { vin: null, ratedCapacityKwh: null });
    expect(updated.vin).toBeNull();
    expect(updated.ratedCapacityWh).toBeNull();
  });

  it("does not allow status or powertrain to be edited through update", async () => {
    const app = await testApp();
    const vehicle = await registerVehicle(app);
    await expect(app.vehicles.update(vehicle.id, { status: "sold" } as never)).rejects.toBeInstanceOf(ValidationError);
    await expect(app.vehicles.update(vehicle.id, { powertrain: "PHEV" } as never)).rejects.toBeInstanceOf(
      ValidationError,
    );
  });
});

describe("sold and retired vehicles (2.1a)", () => {
  it("marks a vehicle sold with a final reading and keeps its history readable", async () => {
    const app = await testApp();
    const vehicle = await registerVehicle(app);
    await app.odometer.record(vehicle.id, { recordedAt: "2026-02-01T08:00:00Z", value: 60000 });

    const result = await app.vehicles.close(vehicle.id, {
      status: "sold",
      date: "2026-03-10",
      finalReading: { value: 61200 },
    });
    const sold = stored(result);

    expect(sold).toMatchObject({ status: "sold", statusDate: "2026-03-10" });
    const history = await app.odometer.history(vehicle.id);
    expect(history.map((r) => [r.value, r.origin])).toEqual([
      [60000, "manual"],
      [61200, "vehicle_status"],
    ]);
    expect(await app.vehicles.get(vehicle.id)).toMatchObject({ status: "sold" });
  });

  it("marks a vehicle retired without a final reading", async () => {
    const app = await testApp();
    const vehicle = await registerVehicle(app);
    const retired = stored(await app.vehicles.close(vehicle.id, { status: "retired", date: "2026-03-10" }));
    expect(retired.status).toBe("retired");
    expect(await app.odometer.history(vehicle.id)).toEqual([]);
  });

  it("rejects new records dated after the closing date", async () => {
    const app = await testApp();
    const vehicle = await registerVehicle(app);
    stored(await app.vehicles.close(vehicle.id, { status: "sold", date: "2026-03-10" }));

    await expect(
      app.odometer.record(vehicle.id, { recordedAt: "2026-03-11T08:00:00Z", value: 100 }),
    ).rejects.toBeInstanceOf(RecordsClosedError);
  });

  it("still accepts records dated on or before the closing date", async () => {
    const app = await testApp();
    const vehicle = await registerVehicle(app);
    stored(await app.vehicles.close(vehicle.id, { status: "sold", date: "2026-03-10" }));

    stored(await app.odometer.record(vehicle.id, { recordedAt: "2026-03-10T08:00:00Z", value: 100 }));
    stored(await app.odometer.record(vehicle.id, { recordedAt: "2026-02-01T08:00:00Z", value: 50 }));
  });

  it("takes new records again after it is reactivated", async () => {
    const app = await testApp();
    const vehicle = await registerVehicle(app);
    stored(await app.vehicles.close(vehicle.id, { status: "sold", date: "2026-03-10" }));

    const active = await app.vehicles.reactivate(vehicle.id);
    expect(active).toMatchObject({ status: "active", statusDate: null });
    stored(await app.odometer.record(vehicle.id, { recordedAt: "2026-04-01T08:00:00Z", value: 200 }));
  });

  it("lists active vehicles first and sold or retired ones separately", async () => {
    const app = await testApp();
    const sold = await registerVehicle(app, { name: "Old car" });
    await registerVehicle(app, { name: "Zeta" });
    await registerVehicle(app, { name: "Alpha" });
    stored(await app.vehicles.close(sold.id, { status: "sold", date: "2026-01-05" }));

    expect((await app.vehicles.list()).map((v) => [v.name, v.status])).toEqual([
      ["Alpha", "active"],
      ["Zeta", "active"],
      ["Old car", "sold"],
    ]);
  });

  it("asks for confirmation of a doubtful final reading and changes nothing until confirmed", async () => {
    const app = await testApp();
    const vehicle = await registerVehicle(app);
    await app.odometer.record(vehicle.id, { recordedAt: "2026-02-01T08:00:00Z", value: 60000 });

    const first = await app.vehicles.close(vehicle.id, {
      status: "sold",
      date: "2026-03-10",
      finalReading: { value: 50000 },
    });
    expect(first.status).toBe("needs_confirmation");
    expect(await app.vehicles.get(vehicle.id)).toMatchObject({ status: "active" });
    expect(await app.odometer.history(vehicle.id)).toHaveLength(1);

    const confirmed = await app.vehicles.close(
      vehicle.id,
      { status: "sold", date: "2026-03-10", finalReading: { value: 50000 } },
      { confirm: true },
    );
    expect(stored(confirmed).status).toBe("sold");
    expect(await app.odometer.history(vehicle.id)).toHaveLength(2);
  });

  it("rejects an invalid date and a final reading dated after the closing date", async () => {
    const app = await testApp();
    const vehicle = await registerVehicle(app);
    await expect(app.vehicles.close(vehicle.id, { status: "sold", date: "10/03/2026" })).rejects.toBeInstanceOf(
      ValidationError,
    );
    await expect(
      app.vehicles.close(vehicle.id, {
        status: "sold",
        date: "2026-03-10",
        finalReading: { value: 100, recordedAt: "2026-03-12T00:00:00Z" },
      }),
    ).rejects.toBeInstanceOf(ValidationError);
  });
});

describe("one distance unit per vehicle (2.1b)", () => {
  it("allows changing the unit while the vehicle has no distance data", async () => {
    const app = await testApp();
    const vehicle = await registerVehicle(app);
    expect((await app.vehicles.update(vehicle.id, { distanceUnit: "mi" })).distanceUnit).toBe("mi");
  });

  it("refuses to change the unit once readings exist and explains why", async () => {
    const app = await testApp();
    const vehicle = await registerVehicle(app);
    await app.odometer.record(vehicle.id, { recordedAt: "2026-02-01T08:00:00Z", value: 12000 });

    const error = await app.vehicles.update(vehicle.id, { distanceUnit: "mi" }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictError);
    expect((error as Error).message).toMatch(/fixed once a vehicle has distance data/);
    expect((await app.vehicles.get(vehicle.id)).distanceUnit).toBe("km");
  });

  it("allows re-submitting the same unit once data exists", async () => {
    const app = await testApp();
    const vehicle = await registerVehicle(app);
    await app.odometer.record(vehicle.id, { recordedAt: "2026-02-01T08:00:00Z", value: 12000 });
    expect((await app.vehicles.update(vehicle.id, { distanceUnit: "km" })).distanceUnit).toBe("km");
  });

  it("labels derived values in the vehicle's unit", async () => {
    const app = await testApp();
    const km = await registerVehicle(app);
    const mi = await registerVehicle(app, { name: "US EV", distanceUnit: "mi" });
    expect(efficiencyLabel(km.distanceUnit)).toBe("kWh/100 km");
    expect(efficiencyLabel(mi.distanceUnit)).toBe("kWh/100 mi");
  });
});
