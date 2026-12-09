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
  ValidationError,
  addDays,
  daysBetween,
  defaultSettings,
  evaluateDueItem,
  type DueContext,
  type ServiceRecordInput,
} from "../../src/core/index.js";
import type { App } from "../../src/app.js";
import { closeTestApps, registerVehicle, stored, testApp } from "../helpers.js";

afterEach(closeTestApps);

const TODAY = "2026-03-20T10:00:00.000Z";

async function setup() {
  const app = await testApp();
  app.setNow(TODAY);
  const vehicle = await registerVehicle(app);
  return { app, vehicle };
}

function visit(app: App, vehicleId: string, overrides: Partial<ServiceRecordInput> = {}) {
  return app.serviceRecords.record(vehicleId, {
    date: "2026-01-10",
    odometer: 10000,
    provider: "Station X",
    workTypes: [{ name: "service", nextDueOdometer: 20000 }],
    ...overrides,
  });
}

async function reading(app: App, vehicleId: string, day: string, value: number) {
  stored(await app.odometer.record(vehicleId, { recordedAt: `${day}T08:00:00Z`, value }));
}

const item = async (app: App, vehicleId: string, name = "service") =>
  (await app.due.list(vehicleId)).items.find((i) => i.workTypeName === name);

describe("next-due values per work type (4b.1)", () => {
  it("stores each work type's own next-due odometer and date and creates a due item for each", async () => {
    const { app, vehicle } = await setup();
    const saved = stored(
      await visit(app, vehicle.id, {
        workTypes: [
          { name: "service", nextDueOdometer: 20000 },
          { name: "wheel alignment", nextDueOdometer: 15000, nextDueDate: "2026-09-10" },
        ],
        jobNumber: "J-1042",
      }),
    );

    const byName = Object.fromEntries(saved.workTypes.map((w) => [w.name, w]));
    expect(byName["service"]).toMatchObject({ nextDueOdometer: 20000, nextDueDate: null });
    expect(byName["wheel alignment"]).toMatchObject({ nextDueOdometer: 15000, nextDueDate: "2026-09-10" });

    const list = await app.due.list(vehicle.id);
    expect(list.items.map((i) => [i.workTypeName, i.nextDueOdometer, i.nextDueDate]).sort()).toEqual([
      ["service", 20000, null],
      ["wheel alignment", 15000, "2026-09-10"],
    ]);
    expect(list.items.every((i) => i.serviceRecordId === saved.id)).toBe(true);
  });

  it("creates no due item for a work type with no next-due value", async () => {
    const { app, vehicle } = await setup();
    stored(await visit(app, vehicle.id, { workTypes: ["service", "inspection"] }));
    expect((await app.due.list(vehicle.id)).items).toEqual([]);
  });

  it("lets a newer visit replace the due item for the same work type and lists the old one as superseded", async () => {
    const { app, vehicle } = await setup();
    const first = stored(await visit(app, vehicle.id));
    const second = stored(
      await visit(app, vehicle.id, {
        date: "2026-03-12",
        odometer: 18500,
        workTypes: [{ name: "service", nextDueOdometer: 28000 }],
      }),
    );

    const list = await app.due.list(vehicle.id);
    expect(list.items.map((i) => [i.workTypeName, i.nextDueOdometer, i.serviceRecordId])).toEqual([
      ["service", 28000, second.id],
    ]);
    expect(list.superseded).toEqual([
      expect.objectContaining({
        workTypeName: "service",
        nextDueOdometer: 20000,
        serviceRecordId: first.id,
        supersededBy: second.id,
      }),
    ]);
  });

  it("leaves another work type's due item untouched when a later visit includes only service", async () => {
    const { app, vehicle } = await setup();
    const first = stored(
      await visit(app, vehicle.id, {
        workTypes: [
          { name: "service", nextDueOdometer: 20000 },
          { name: "wheel alignment", nextDueOdometer: 15000 },
        ],
      }),
    );
    const second = stored(
      await visit(app, vehicle.id, {
        date: "2026-03-12",
        odometer: 14000,
        workTypes: [{ name: "service", nextDueOdometer: 24000 }],
      }),
    );

    const items = (await app.due.list(vehicle.id)).items;
    const byName = Object.fromEntries(items.map((i) => [i.workTypeName, i]));
    expect(byName["service"]).toMatchObject({ nextDueOdometer: 24000, serviceRecordId: second.id });
    expect(byName["wheel alignment"]).toMatchObject({ nextDueOdometer: 15000, serviceRecordId: first.id });
  });

  it("keeps the earlier due item when a later visit includes the work type but gives no next-due value", async () => {
    const { app, vehicle } = await setup();
    const first = stored(await visit(app, vehicle.id));
    stored(await visit(app, vehicle.id, { date: "2026-03-12", odometer: 18500, workTypes: ["service"] }));

    const list = await app.due.list(vehicle.id);
    expect(list.items).toHaveLength(1);
    expect(list.items[0]).toMatchObject({ nextDueOdometer: 20000, serviceRecordId: first.id });
    expect(list.superseded).toEqual([]);
  });

  it("restores the earlier due item when the record holding the current one is deleted", async () => {
    const { app, vehicle } = await setup();
    const first = stored(await visit(app, vehicle.id));
    const second = stored(
      await visit(app, vehicle.id, {
        date: "2026-03-12",
        odometer: 18500,
        workTypes: [{ name: "service", nextDueOdometer: 28000 }],
      }),
    );
    expect((await item(app, vehicle.id))?.nextDueOdometer).toBe(28000);

    await app.serviceRecords.delete(second.id);

    const list = await app.due.list(vehicle.id);
    expect(list.items).toHaveLength(1);
    expect(list.items[0]).toMatchObject({ nextDueOdometer: 20000, serviceRecordId: first.id });
    expect(list.superseded).toEqual([]);
  });

  it("removes the due item entirely when its only record is deleted", async () => {
    const { app, vehicle } = await setup();
    const only = stored(await visit(app, vehicle.id));
    await app.serviceRecords.delete(only.id);
    expect((await app.due.list(vehicle.id)).items).toEqual([]);
  });

  it("breaks a tie between visits on the same date by which was recorded last", async () => {
    const { app, vehicle } = await setup();
    app.setNow("2026-03-12T08:00:00.000Z");
    stored(await visit(app, vehicle.id, { date: "2026-03-12", odometer: 18500, jobNumber: "J-1" }));
    app.setNow("2026-03-12T09:00:00.000Z");
    const later = stored(
      await visit(app, vehicle.id, {
        date: "2026-03-12",
        odometer: 18510,
        jobNumber: "J-2",
        workTypes: [{ name: "service", nextDueOdometer: 30000 }],
      }),
    );
    app.setNow(TODAY);
    expect((await item(app, vehicle.id))).toMatchObject({ nextDueOdometer: 30000, serviceRecordId: later.id });
  });

  it("keeps next-due values on edit when a work type is listed by name only", async () => {
    const { app, vehicle } = await setup();
    const saved = stored(await visit(app, vehicle.id));
    stored(await app.serviceRecords.update(saved.id, { workTypes: ["service", "inspection"] }));
    expect((await item(app, vehicle.id))?.nextDueOdometer).toBe(20000);
  });

  it("changes and clears next-due values on edit", async () => {
    const { app, vehicle } = await setup();
    const saved = stored(await visit(app, vehicle.id));

    stored(
      await app.serviceRecords.update(saved.id, {
        workTypes: [{ name: "service", nextDueOdometer: 21000, nextDueDate: "2026-12-01" }],
      }),
    );
    expect(await item(app, vehicle.id)).toMatchObject({ nextDueOdometer: 21000, nextDueDate: "2026-12-01" });

    stored(await app.serviceRecords.update(saved.id, { workTypes: [{ name: "service", nextDueOdometer: null }] }));
    expect(await item(app, vehicle.id)).toMatchObject({ nextDueOdometer: null, nextDueDate: "2026-12-01" });

    stored(await app.serviceRecords.update(saved.id, { workTypes: [{ name: "service", nextDueDate: null }] }));
    expect(await item(app, vehicle.id)).toBeUndefined();
  });

  it("supports a due date with no due odometer", async () => {
    const { app, vehicle } = await setup();
    stored(await visit(app, vehicle.id, { workTypes: [{ name: "wheel alignment", nextDueDate: "2026-09-10" }] }));
    expect(await item(app, vehicle.id, "wheel alignment")).toMatchObject({
      nextDueOdometer: null,
      nextDueDate: "2026-09-10",
      distanceRemaining: null,
    });
  });

  it("warns when a next-due value is earlier than the visit itself, and stores it once confirmed", async () => {
    const { app, vehicle } = await setup();
    const input = { workTypes: [{ name: "service", nextDueOdometer: 5000, nextDueDate: "2025-01-01" }] };
    const result = await app.serviceRecords.record(vehicle.id, {
      date: "2026-01-10",
      odometer: 10000,
      provider: "Station X",
      ...input,
    });
    expect(result.status).toBe("needs_confirmation");
    if (result.status === "needs_confirmation") {
      expect(result.warnings.map((w) => w.code)).toEqual(["next_due_before_visit"]);
    }
    expect((await app.due.list(vehicle.id)).items).toEqual([]);

    stored(
      await app.serviceRecords.record(
        vehicle.id,
        { date: "2026-01-10", odometer: 10000, provider: "Station X", ...input },
        { confirm: true },
      ),
    );
    expect((await app.due.list(vehicle.id)).items).toHaveLength(1);
  });

  it("rejects malformed next-due values and reports an unknown vehicle", async () => {
    const { app, vehicle } = await setup();
    for (const workTypes of [
      [{ name: "service", nextDueOdometer: -1 }],
      [{ name: "service", nextDueOdometer: 20000.5 }],
      [{ name: "service", nextDueDate: "10/09/2026" }],
    ]) {
      await expect(visit(app, vehicle.id, { workTypes })).rejects.toBeInstanceOf(ValidationError);
    }
    await expect(app.due.list("nope")).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe("due status (4b.2)", () => {
  it("shows the distance remaining and says distance decided the status", async () => {
    const { app, vehicle } = await setup();
    stored(await visit(app, vehicle.id));
    await reading(app, vehicle.id, "2026-03-20", 19200);

    expect(await item(app, vehicle.id)).toMatchObject({
      distanceRemaining: 800,
      status: "due_soon",
      decidedBy: "distance",
      distanceMayBeOutOfDate: false,
    });
  });

  it("is upcoming while the due odometer is far away", async () => {
    const { app, vehicle } = await setup();
    stored(await visit(app, vehicle.id));
    await reading(app, vehicle.id, "2026-03-20", 12000);
    expect(await item(app, vehicle.id)).toMatchObject({ distanceRemaining: 8000, status: "upcoming", decidedBy: "distance" });
  });

  it("is overdue once the due odometer has been passed", async () => {
    const { app, vehicle } = await setup();
    stored(await visit(app, vehicle.id));
    await reading(app, vehicle.id, "2026-03-20", 20300);
    expect(await item(app, vehicle.id)).toMatchObject({ distanceRemaining: -300, status: "overdue", decidedBy: "distance" });
  });

  it("is overdue by date when the due date has passed, and says the date decided it", async () => {
    const { app, vehicle } = await setup();
    stored(await visit(app, vehicle.id, { workTypes: [{ name: "service", nextDueOdometer: 25000, nextDueDate: "2026-03-10" }] }));
    await reading(app, vehicle.id, "2026-03-20", 12000);
    expect(await item(app, vehicle.id)).toMatchObject({ daysRemaining: -10, status: "overdue", decidedBy: "date" });
  });

  it("takes the most urgent of distance and date", async () => {
    const { app, vehicle } = await setup();
    stored(await visit(app, vehicle.id, { workTypes: [{ name: "service", nextDueOdometer: 20000, nextDueDate: "2026-12-01" }] }));
    await reading(app, vehicle.id, "2026-03-20", 20300);
    expect(await item(app, vehicle.id)).toMatchObject({ status: "overdue", decidedBy: "distance" });
  });

  it("credits distance when distance and date are equally urgent", async () => {
    const { app, vehicle } = await setup();
    stored(await visit(app, vehicle.id, { workTypes: [{ name: "service", nextDueOdometer: 20000, nextDueDate: "2026-04-09" }] }));
    await reading(app, vehicle.id, "2026-03-20", 19200);
    expect(await item(app, vehicle.id)).toMatchObject({ status: "due_soon", decidedBy: "distance" });
  });

  it("flags distance remaining as possibly out of date when the latest reading is old", async () => {
    const { app, vehicle } = await setup();
    stored(await visit(app, vehicle.id));
    await reading(app, vehicle.id, "2026-03-01", 19200);
    expect(await item(app, vehicle.id)).toMatchObject({ distanceMayBeOutOfDate: true });

    await reading(app, vehicle.id, "2026-03-19", 19400);
    expect(await item(app, vehicle.id)).toMatchObject({ distanceMayBeOutOfDate: false });
  });

  it("does not flag a due item that has no due odometer", async () => {
    const { app, vehicle } = await setup();
    stored(await visit(app, vehicle.id, { workTypes: [{ name: "service", nextDueDate: "2026-09-10" }] }));
    expect(await item(app, vehicle.id)).toMatchObject({ distanceMayBeOutOfDate: false, decidedBy: "date" });
  });

  it("treats exactly the due odometer as due soon, not overdue", async () => {
    const { app, vehicle } = await setup();
    stored(await visit(app, vehicle.id));
    await reading(app, vehicle.id, "2026-03-20", 20000);
    expect(await item(app, vehicle.id)).toMatchObject({ distanceRemaining: 0, status: "due_soon" });
  });

  it("uses the configurable stale threshold", async () => {
    const { app, vehicle } = await setup();
    stored(await visit(app, vehicle.id));
    await reading(app, vehicle.id, "2026-03-10", 19000);
    expect((await item(app, vehicle.id))?.distanceMayBeOutOfDate).toBe(false);
    await app.settings.set("staleOdometerDays", 5);
    expect((await item(app, vehicle.id))?.distanceMayBeOutOfDate).toBe(true);
  });
});

describe("evaluating without readings", () => {
  const settings = defaultSettings();
  const base = {
    workTypeId: "wt",
    workTypeName: "service",
    serviceRecordId: "r",
    visitDate: "2026-01-10",
  };
  const ctx = (overrides: Partial<DueContext> = {}): DueContext => ({
    today: "2026-03-20",
    readings: [],
    settings,
    ...overrides,
  });

  it("cannot judge a due odometer without any reading: upcoming, undecided, possibly out of date", () => {
    const result = evaluateDueItem({ ...base, nextDueOdometer: 20000, nextDueDate: null }, ctx());
    expect(result).toMatchObject({
      status: "upcoming",
      decidedBy: null,
      distanceRemaining: null,
      distanceMayBeOutOfDate: true,
      estimate: null,
      expectedDue: null,
    });
  });

  it("can still judge a due date without any reading", () => {
    const result = evaluateDueItem({ ...base, nextDueOdometer: 20000, nextDueDate: "2026-03-25" }, ctx());
    expect(result).toMatchObject({ status: "due_soon", decidedBy: "date", daysRemaining: 5 });
  });

  it("does the date arithmetic in whole days across month and year ends", () => {
    expect(daysBetween("2026-03-20", "2026-04-09")).toBe(20);
    expect(daysBetween("2026-12-30", "2027-01-02")).toBe(3);
    expect(daysBetween("2026-03-20", "2026-03-10")).toBe(-10);
    expect(addDays("2026-03-20", 20)).toBe("2026-04-09");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-20", -30)).toBe("2026-02-18");
  });
});

describe("due-soon window (4b.2a)", () => {
  const settings = defaultSettings();
  const values = {
    workTypeId: "wt",
    workTypeName: "service",
    serviceRecordId: "r",
    visitDate: "2026-01-10",
  };
  const at = (value: number) => ({
    today: "2026-03-20",
    readings: [{ recordedAt: "2026-03-20T08:00:00.000Z", value }],
    settings,
  });

  it("is due soon at exactly the default 1,000 and upcoming just beyond it", () => {
    expect(evaluateDueItem({ ...values, nextDueOdometer: 20000, nextDueDate: null }, at(19000)).status).toBe("due_soon");
    expect(evaluateDueItem({ ...values, nextDueOdometer: 20000, nextDueDate: null }, at(18999)).status).toBe("upcoming");
  });

  it("is due soon at exactly the default 30 days and upcoming just beyond it", () => {
    const ctx = { today: "2026-03-20", readings: [], settings };
    expect(evaluateDueItem({ ...values, nextDueOdometer: null, nextDueDate: "2026-04-19" }, ctx).status).toBe("due_soon");
    expect(evaluateDueItem({ ...values, nextDueOdometer: null, nextDueDate: "2026-04-20" }, ctx).status).toBe("upcoming");
  });

  it("is due soon by date when the date is 20 days away and the distance is still far", async () => {
    const { app, vehicle } = await setup();
    stored(await visit(app, vehicle.id, { workTypes: [{ name: "service", nextDueOdometer: 30000, nextDueDate: "2026-04-09" }] }));
    await reading(app, vehicle.id, "2026-03-20", 12000);
    expect(await item(app, vehicle.id)).toMatchObject({ status: "due_soon", decidedBy: "date", daysRemaining: 20 });
  });

  it("follows a changed distance window", async () => {
    const { app, vehicle } = await setup();
    stored(await visit(app, vehicle.id));
    await reading(app, vehicle.id, "2026-03-20", 18600);
    expect((await item(app, vehicle.id))?.status).toBe("upcoming");

    await app.settings.set("dueSoonDistance", 1500);
    expect((await item(app, vehicle.id))?.status).toBe("due_soon");
  });

  it("follows a changed time window", async () => {
    const { app, vehicle } = await setup();
    stored(await visit(app, vehicle.id, { workTypes: [{ name: "service", nextDueDate: "2026-05-10" }] }));
    expect((await item(app, vehicle.id))?.status).toBe("upcoming");

    await app.settings.set("dueSoonDays", 60);
    expect((await item(app, vehicle.id))?.status).toBe("due_soon");
  });
});

describe("time-to-due estimate (4b.2b)", () => {
  /** Due at 20,000; readings 10 days apart averaging 40 a day, the latest at 19,200. */
  async function steadyDriving() {
    const ctx = await setup();
    stored(await visit(ctx.app, ctx.vehicle.id));
    await reading(ctx.app, ctx.vehicle.id, "2026-03-10", 18800);
    await reading(ctx.app, ctx.vehicle.id, "2026-03-15", 19000);
    await reading(ctx.app, ctx.vehicle.id, "2026-03-20", 19200);
    return ctx;
  }

  it("estimates about 20 days when 800 remain and the recent average is 40 a day", async () => {
    const { app, vehicle } = await steadyDriving();
    const result = await item(app, vehicle.id);
    expect(result?.distanceRemaining).toBe(800);
    expect(result?.estimate).toEqual({ kind: "estimated", averagePerDay: 40, daysToDue: 20, estimatedDate: "2026-04-09" });
    expect(result?.expectedDue).toEqual({ date: "2026-04-09", basis: "distance_estimate" });
  });

  it("shows no estimate and says why when there are too few recent readings", async () => {
    const { app, vehicle } = await setup();
    stored(await visit(app, vehicle.id));
    await reading(app, vehicle.id, "2026-03-15", 19000);
    await reading(app, vehicle.id, "2026-03-20", 19200);

    const result = await item(app, vehicle.id);
    expect(result?.estimate).toEqual({ kind: "insufficient", reason: "not_enough_readings" });
    expect(result?.expectedDue).toBeNull();
  });

  it("ignores readings older than the recent period", async () => {
    const { app, vehicle } = await setup();
    stored(await visit(app, vehicle.id));
    // Plenty of readings, but all but two fall outside the 30-day window.
    await reading(app, vehicle.id, "2026-01-20", 12000);
    await reading(app, vehicle.id, "2026-02-01", 14000);
    await reading(app, vehicle.id, "2026-02-10", 16000);
    await reading(app, vehicle.id, "2026-03-15", 19000);
    await reading(app, vehicle.id, "2026-03-20", 19200);
    expect((await item(app, vehicle.id))?.estimate).toEqual({ kind: "insufficient", reason: "not_enough_readings" });
  });

  it("shows no estimate when nothing was driven recently", async () => {
    const { app, vehicle } = await setup();
    stored(await visit(app, vehicle.id));
    await reading(app, vehicle.id, "2026-03-10", 19200);
    await reading(app, vehicle.id, "2026-03-15", 19200);
    await reading(app, vehicle.id, "2026-03-20", 19200);
    expect((await item(app, vehicle.id))?.estimate).toEqual({ kind: "insufficient", reason: "no_recent_distance" });
  });

  it("expects the earlier of the garage's date and the estimate, and says which", async () => {
    const earlierDate = await steadyDriving();
    // The estimate is 9 April; the garage's date of 1 April is earlier.
    stored(
      await visit(earlierDate.app, earlierDate.vehicle.id, {
        date: "2026-03-12",
        odometer: 18900,
        workTypes: [{ name: "service", nextDueOdometer: 20000, nextDueDate: "2026-04-01" }],
      }),
    );
    expect((await item(earlierDate.app, earlierDate.vehicle.id))?.expectedDue).toEqual({ date: "2026-04-01", basis: "date" });
  });

  it("expects the estimate when it falls before the garage's date", async () => {
    const { app, vehicle } = await setup();
    stored(
      await visit(app, vehicle.id, { workTypes: [{ name: "service", nextDueOdometer: 20000, nextDueDate: "2026-05-01" }] }),
    );
    await reading(app, vehicle.id, "2026-03-10", 18800);
    await reading(app, vehicle.id, "2026-03-15", 19000);
    await reading(app, vehicle.id, "2026-03-20", 19200);
    expect((await item(app, vehicle.id))?.expectedDue).toEqual({ date: "2026-04-09", basis: "distance_estimate" });
  });

  it("expects the garage's date when there is no estimate", async () => {
    const { app, vehicle } = await setup();
    stored(
      await visit(app, vehicle.id, { workTypes: [{ name: "service", nextDueOdometer: 20000, nextDueDate: "2026-05-01" }] }),
    );
    expect((await item(app, vehicle.id))?.expectedDue).toEqual({ date: "2026-05-01", basis: "date" });
  });

  it("makes no estimate once the due odometer has been passed, or for a date-only item", async () => {
    const { app, vehicle } = await setup();
    stored(await visit(app, vehicle.id, { workTypes: [{ name: "service", nextDueOdometer: 20000 }, { name: "wheel alignment", nextDueDate: "2026-09-10" }] }));
    await reading(app, vehicle.id, "2026-03-10", 20100);
    await reading(app, vehicle.id, "2026-03-15", 20200);
    await reading(app, vehicle.id, "2026-03-20", 20300);
    expect((await item(app, vehicle.id))?.estimate).toBeNull();
    expect((await item(app, vehicle.id, "wheel alignment"))?.estimate).toBeNull();
  });

  it("uses the configurable minimum number of readings", async () => {
    const { app, vehicle } = await steadyDriving();
    expect((await item(app, vehicle.id))?.estimate?.kind).toBe("estimated");
    await app.settings.set("dueEstimateMinReadings", 4);
    expect((await item(app, vehicle.id))?.estimate).toEqual({ kind: "insufficient", reason: "not_enough_readings" });
  });
});

describe("due list read model (4b.3)", () => {
  async function mixedList() {
    const ctx = await setup();
    stored(
      await visit(ctx.app, ctx.vehicle.id, {
        workTypes: [
          { name: "service", nextDueOdometer: 20000 },
          { name: "wheel alignment", nextDueOdometer: 19000 },
          { name: "coolant service", nextDueOdometer: 19900 },
          { name: "inspection", nextDueDate: "2026-12-01" },
        ],
      }),
    );
    await reading(ctx.app, ctx.vehicle.id, "2026-03-20", 19200);
    return ctx;
  }

  it("orders items overdue, then due soon (soonest first), then upcoming", async () => {
    const { app, vehicle } = await mixedList();
    const list = await app.due.list(vehicle.id);
    expect(list.items.map((i) => [i.workTypeName, i.status])).toEqual([
      ["wheel alignment", "overdue"],
      ["coolant service", "due_soon"],
      ["service", "due_soon"],
      ["inspection", "upcoming"],
    ]);
  });

  it("counts overdue and due-soon items in the badge", async () => {
    const { app, vehicle } = await mixedList();
    expect((await app.due.list(vehicle.id)).badge).toBe(3);
  });

  it("shows no badge when nothing is overdue or due soon, yet still lists upcoming items", async () => {
    const { app, vehicle } = await setup();
    stored(await visit(app, vehicle.id));
    await reading(app, vehicle.id, "2026-03-20", 12000);

    const list = await app.due.list(vehicle.id);
    expect(list.badge).toBe(0);
    expect(list.items.map((i) => i.status)).toEqual(["upcoming"]);
  });

  it("has an empty list and no badge for a vehicle with nothing due", async () => {
    const { app, vehicle } = await setup();
    expect(await app.due.list(vehicle.id)).toEqual({ items: [], superseded: [], badge: 0 });
  });

  it("orders items of equal status by how soon they are expected, using the estimate", async () => {
    const { app, vehicle } = await setup();
    stored(
      await visit(app, vehicle.id, {
        workTypes: [
          { name: "service", nextDueOdometer: 20000 },
          { name: "wheel alignment", nextDueOdometer: 19500 },
        ],
      }),
    );
    await reading(app, vehicle.id, "2026-03-10", 18800);
    await reading(app, vehicle.id, "2026-03-15", 19000);
    await reading(app, vehicle.id, "2026-03-20", 19200);

    const list = await app.due.list(vehicle.id);
    expect(list.items.map((i) => [i.workTypeName, i.estimate?.kind === "estimated" ? i.estimate.daysToDue : null])).toEqual([
      ["wheel alignment", 8],
      ["service", 20],
    ]);
  });

  it("keeps superseded items out of the list and the badge", async () => {
    const { app, vehicle } = await setup();
    stored(await visit(app, vehicle.id));
    stored(
      await visit(app, vehicle.id, {
        date: "2026-03-12",
        odometer: 18500,
        workTypes: [{ name: "service", nextDueOdometer: 28000 }],
      }),
    );
    await reading(app, vehicle.id, "2026-03-20", 19200);

    const list = await app.due.list(vehicle.id);
    expect(list.items).toHaveLength(1);
    expect(list.items[0]).toMatchObject({ nextDueOdometer: 28000, status: "upcoming" });
    expect(list.superseded).toHaveLength(1);
    expect(list.badge).toBe(0);
  });
});
