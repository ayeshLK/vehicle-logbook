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
import { buildEdit, formFromRecord, isEmptyEdit, rowForIssue } from "../../web/src/serviceEdit.js";
import type { ServiceRecord } from "../../web/src/types.js";

const record: ServiceRecord = {
  id: "r1",
  vehicleId: "v1",
  date: "2026-03-12",
  odometer: 10000,
  provider: "Station X",
  jobNumber: "J-1042",
  serviceAdvisor: null,
  technician: null,
  reportVin: null,
  socPercent: 80,
  notes: "Wipers topped up.",
  costMinor: 12000,
  currency: "LKR",
  workTypes: [
    { id: "w1", name: "service", nextDueOdometer: 20000, nextDueDate: null },
    { id: "w2", name: "wheel alignment", nextDueOdometer: 15000, nextDueDate: "2026-09-10" },
  ],
  keyValues: [
    { id: "k1", key: "tread front left", valueText: "5.2", valueNumber: 5.2, unit: "mm", groupLabel: null, phase: null, attachmentId: null },
    { id: "k2", key: "coolant level", valueText: "OK", valueNumber: null, unit: null, groupLabel: "engine bay", phase: "after", attachmentId: null },
  ],
  attachments: [],
};

/** The form as it opens, then the changes the owner makes to it. */
function edited(change: (form: ReturnType<typeof formFromRecord>) => void) {
  const form = formFromRecord(record, "LKR");
  change(form);
  return buildEdit(record, form.visit, form.types, form.rows);
}

describe("filling the form from a saved visit", () => {
  it("shows every saved value as text, with cost in major units and the readings as rows that know their ids", () => {
    const form = formFromRecord(record, "LKR");
    expect(form.visit).toMatchObject({ date: "2026-03-12", odometer: "10000", provider: "Station X", socPercent: "80", costAmount: "120", currency: "LKR", notes: "Wipers topped up.", serviceAdvisor: "" });
    expect(form.types).toEqual([
      { name: "service", nextDueOdometer: "20000", nextDueDate: "" },
      { name: "wheel alignment", nextDueOdometer: "15000", nextDueDate: "2026-09-10" },
    ]);
    expect(form.rows.map((r) => [r.readingId, r.key, r.value, r.unit, r.group, r.phase, r.more])).toEqual([
      ["k1", "tread front left", "5.2", "mm", "", "", false],
      ["k2", "coolant level", "OK", "", "engine bay", "after", true],
    ]);
    expect(form.nextRow).toBe(3);
  });

  it("uses the given currency when the visit has no cost", () => {
    const form = formFromRecord({ ...record, costMinor: null, currency: null }, "USD");
    expect(form.visit.costAmount).toBe("");
    expect(form.visit.currency).toBe("USD");
  });
});

describe("turning the form back into changes", () => {
  it("is empty when nothing was changed", () => {
    const built = edited(() => undefined);
    expect(built.edit).toEqual({});
    expect(isEmptyEdit(built.edit)).toBe(true);
  });

  it("ignores stray spaces and a different order of work types", () => {
    const built = edited((f) => {
      f.visit.provider = "  Station X ";
      f.visit.jobNumber = " J-1042 ";
      f.types.reverse();
      f.rows[0]!.value = "5.2 ";
    });
    expect(built.edit).toEqual({});
  });

  it("sends only the visit fields that changed", () => {
    const built = edited((f) => {
      f.visit.odometer = "10500";
      f.visit.provider = "Station Y";
      f.visit.date = "2026-03-13";
    });
    expect(built.edit).toEqual({ date: "2026-03-13", odometer: 10500, provider: "Station Y" });
  });

  it("clears an optional field with null, and sets one that was empty", () => {
    const built = edited((f) => {
      f.visit.jobNumber = "";
      f.visit.socPercent = "";
      f.visit.notes = "  ";
      f.visit.technician = "Nimal";
    });
    expect(built.edit).toEqual({ jobNumber: null, socPercent: null, notes: null, technician: "Nimal" });
  });

  it("changes, sets and clears the cost", () => {
    expect(edited((f) => { f.visit.costAmount = "150.5"; }).edit).toEqual({ cost: { amount: 150.5, currency: "LKR" } });
    expect(edited((f) => { f.visit.currency = "USD"; }).edit).toEqual({ cost: { amount: 120, currency: "USD" } });
    expect(edited((f) => { f.visit.costAmount = ""; }).edit).toEqual({ cost: null });
    expect(edited((f) => { f.visit.costAmount = "0"; }).edit).toEqual({ cost: { amount: 0, currency: "LKR" } });
  });

  it("keeps text that is not a number as typed, so the server refuses it instead of reading it as 'clear'", () => {
    const built = edited((f) => {
      f.visit.odometer = "10k";
      f.visit.socPercent = "eighty";
      f.visit.costAmount = "a lot";
    });
    expect(built.edit).toEqual({ odometer: "10k", socPercent: "eighty", cost: { amount: "a lot", currency: "LKR" } });
    expect(JSON.parse(JSON.stringify(built.edit)).socPercent).toBe("eighty");
  });

  it("sends the whole work-type list when a next-due value or a type changed", () => {
    expect(edited((f) => { f.types[0]!.nextDueOdometer = "25000"; }).edit).toEqual({
      workTypes: [{ name: "service", nextDueOdometer: 25000 }, { name: "wheel alignment", nextDueOdometer: 15000, nextDueDate: "2026-09-10" }],
    });
    expect(edited((f) => { f.types.push({ name: "inspection", nextDueOdometer: "", nextDueDate: "" }); }).edit.workTypes).toEqual([
      { name: "service", nextDueOdometer: 20000 },
      { name: "wheel alignment", nextDueOdometer: 15000, nextDueDate: "2026-09-10" },
      "inspection",
    ]);
    expect(edited((f) => { f.types.splice(1, 1); }).edit.workTypes).toEqual([{ name: "service", nextDueOdometer: 20000 }]);
    expect(edited((f) => { f.types[1]!.nextDueDate = ""; }).edit.workTypes).toBeDefined();
  });

  it("sends a changed reading by its id with only the boxes that changed", () => {
    const built = edited((f) => {
      f.rows[0]!.value = "5.0";
      f.rows[1]!.group = "";
    });
    expect(built.edit).toEqual({ readings: { update: [{ id: "k1", value: "5.0" }, { id: "k2", group: null }] } });
    expect(built.updateRowIds).toEqual([1, 2]);
  });

  it("sends an added reading, and ignores a new row left blank", () => {
    const built = edited((f) => {
      f.rows.push({ id: f.nextRow, key: "front left camber", value: "-0.8", unit: "deg", group: "wheel alignment", phase: "before", more: true });
      f.rows.push({ id: f.nextRow + 1, key: " ", value: "", unit: "", group: "", phase: "", more: false });
    });
    expect(built.edit).toEqual({
      readings: { add: [{ key: "front left camber", value: "-0.8", unit: "deg", group: "wheel alignment", phase: "before" }] },
    });
    expect(built.addRowIds).toEqual([3]);
  });

  it("sends a removed reading, meaning a saved reading whose row is gone", () => {
    const built = edited((f) => { f.rows = f.rows.filter((r) => r.readingId !== "k2"); });
    expect(built.edit).toEqual({ readings: { remove: ["k2"] } });
  });

  it("sends a saved reading whose boxes were emptied as a change, so the server refuses it, rather than dropping it", () => {
    const built = edited((f) => { f.rows[0]!.key = ""; f.rows[0]!.value = ""; });
    expect(built.edit.readings).toEqual({ update: [{ id: "k1", key: "", value: "" }] });
    expect(built.edit.readings?.remove).toBeUndefined();
  });

  it("combines visit changes with all three kinds of reading change", () => {
    const built = edited((f) => {
      f.visit.notes = "Changed";
      f.rows[0]!.value = "4.9";
      f.rows = f.rows.filter((r) => r.readingId !== "k2");
      f.rows.push({ id: f.nextRow, key: "washer fluid", value: "full", unit: "", group: "", phase: "", more: false });
    });
    expect(built.edit).toEqual({
      notes: "Changed",
      readings: { update: [{ id: "k1", value: "4.9" }], add: [{ key: "washer fluid", value: "full" }], remove: ["k2"] },
    });
  });
});

describe("placing a server message beside the right reading row", () => {
  it("finds the row a changed or added reading came from, and ignores other fields", () => {
    const built = edited((f) => {
      f.rows[1]!.value = "";
      f.rows.push({ id: f.nextRow, key: "x", value: "", unit: "", group: "", phase: "", more: false });
    });
    expect(rowForIssue("readings.update.0.value", built)).toEqual({ rowId: 2, box: "value" });
    expect(rowForIssue("readings.add.0.value", built)).toEqual({ rowId: 3, box: "value" });
    expect(rowForIssue("readings.update.5.value", built)).toBeNull();
    expect(rowForIssue("date", built)).toBeNull();
    expect(rowForIssue("readings.remove.0", built)).toBeNull();
  });
});
