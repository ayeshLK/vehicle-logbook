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
import { buildChargeEdit, isEmptyChargeEdit, isWorkedOut, valuesFromSession, type ChargeValues } from "../../web/src/chargeEdit.js";
import { inputToIso, isoToInput } from "../../web/src/format.js";
import type { ChargingSession } from "../../web/src/types.js";

/** A charge whose energy into the battery was read from the car. */
const measured: ChargingSession = {
  id: "c1",
  vehicleId: "v1",
  startedAt: "2026-03-02T18:00:00.000Z",
  durationMinutes: 45,
  chargerEnergyWh: 38500,
  batteryEnergyWh: 37900,
  batteryEnergyBasis: "measured",
  odometer: 12430,
  category: "public",
  chargingType: "DC",
  sourceName: "Network X",
  costMinor: 420000,
  currency: "LKR",
  startSocPercent: 20,
  endSocPercent: 80,
  peakPowerW: 95000,
  temperatureC: 31,
};

/** A charge from a car that shows only the battery percentage: the energy was worked out from the levels. */
const workedOut: ChargingSession = {
  ...measured,
  id: "c2",
  batteryEnergyWh: 36300,
  batteryEnergyBasis: "from_battery_level",
  sourceName: null,
  costMinor: null,
  currency: null,
  peakPowerW: null,
  temperatureC: null,
};

/** The form as it opens for a charge, then the changes the owner makes to it. */
function edited(session: ChargingSession, change: (values: ChargeValues) => void) {
  const values = valuesFromSession(session, "LKR");
  change(values);
  return buildChargeEdit(session, values);
}

describe("filling the form from a saved charge", () => {
  it("shows every saved value as text, in kWh and in whole currency units", () => {
    const values = valuesFromSession(measured, "LKR");
    expect(values).toMatchObject({
      durationMinutes: "45", chargerEnergyKwh: "38.5", batteryEnergyKwh: "37.9", odometer: "12430", category: "public", chargingType: "DC",
      sourceName: "Network X", startSocPercent: "20", endSocPercent: "80", costAmount: "4200", currency: "LKR", peakPowerKw: "95", temperatureC: "31",
    });
  });

  it("shows the time in local time to the minute, which turns back into the same minute", () => {
    const values = valuesFromSession(measured, "LKR");
    expect(values.startedAt).toBe(isoToInput(measured.startedAt));
    expect(values.startedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
    expect(inputToIso(values.startedAt)).toBe("2026-03-02T18:00:00.000Z");
  });

  it("leaves the battery energy box empty for a worked-out charge, and says so", () => {
    expect(isWorkedOut(workedOut)).toBe(true);
    expect(isWorkedOut(measured)).toBe(false);
    expect(valuesFromSession(workedOut, "LKR").batteryEnergyKwh).toBe("");
  });

  it("uses the given currency, and empty boxes, for a charge without the optional values", () => {
    expect(valuesFromSession(workedOut, "USD")).toMatchObject({ costAmount: "", currency: "USD", peakPowerKw: "", temperatureC: "", sourceName: "" });
  });
});

describe("turning the form back into changes", () => {
  it("is empty when nothing was changed, for a measured and for a worked-out charge", () => {
    for (const session of [measured, workedOut]) {
      const edit = edited(session, () => undefined);
      expect(edit).toEqual({});
      expect(isEmptyChargeEdit(edit)).toBe(true);
    }
  });

  it("sends a changed odometer alone, leaving everything else out", () => {
    expect(edited(measured, (v) => { v.odometer = "12440"; })).toEqual({ odometer: 12440 });
  });

  it("does not treat a saved time with seconds as a change, because the box shows only minutes", () => {
    const withSeconds = { ...measured, startedAt: "2026-03-02T18:00:42.123Z" };
    expect(edited(withSeconds, () => undefined)).toEqual({});
  });

  it("sends a changed start time as an ISO time", () => {
    const edit = edited(measured, (v) => {
      const d = new Date(inputToIso(v.startedAt));
      d.setMinutes(d.getMinutes() + 15);
      v.startedAt = isoToInput(d.toISOString());
    });
    expect(edit).toEqual({ startedAt: "2026-03-02T18:15:00.000Z" });
  });

  it("sends changed energy, duration, category, type and levels in the units the server takes", () => {
    const edit = edited(measured, (v) => {
      v.chargerEnergyKwh = "40.25";
      v.durationMinutes = "50";
      v.category = "home";
      v.chargingType = "AC";
      v.startSocPercent = "15";
    });
    expect(edit).toEqual({ chargerEnergyKwh: 40.25, durationMinutes: 50, category: "home", chargingType: "AC", startSocPercent: 15 });
  });

  it("ignores stray spaces and a source name that differs only in capital letters", () => {
    expect(edited(measured, (v) => { v.sourceName = "  network x "; v.currency = " lkr "; })).toEqual({});
  });
});

describe("the energy into the battery", () => {
  it("leaves a worked-out energy alone when its box is untouched, even when other values change", () => {
    const edit = edited(workedOut, (v) => { v.odometer = "12440"; v.endSocPercent = "90"; });
    expect(edit).toEqual({ odometer: 12440, endSocPercent: 90 });
    expect(edit).not.toHaveProperty("batteryEnergyKwh");
  });

  it("sends a typed number over a worked-out energy, which the server records as measured", () => {
    expect(edited(workedOut, (v) => { v.batteryEnergyKwh = "29.5"; })).toEqual({ batteryEnergyKwh: 29.5 });
  });

  it("sends null when a measured energy is emptied, so the server works it out from the levels", () => {
    expect(edited(measured, (v) => { v.batteryEnergyKwh = ""; })).toEqual({ batteryEnergyKwh: null });
  });

  it("sends a changed measured energy, and nothing when it is the same figure", () => {
    expect(edited(measured, (v) => { v.batteryEnergyKwh = "36.2"; })).toEqual({ batteryEnergyKwh: 36.2 });
    expect(edited(measured, (v) => { v.batteryEnergyKwh = "37.90"; })).toEqual({});
  });
});

describe("optional values", () => {
  it("clears a level, the peak power, the temperature and the cost with null", () => {
    const edit = edited(measured, (v) => {
      v.endSocPercent = "";
      v.peakPowerKw = "";
      v.temperatureC = "";
      v.costAmount = "";
    });
    expect(edit).toEqual({ endSocPercent: null, peakPowerKw: null, temperatureC: null, cost: null });
  });

  it("sets a value that was empty, and changes the peak power and temperature", () => {
    expect(edited(workedOut, (v) => { v.peakPowerKw = "50"; v.temperatureC = "28"; })).toEqual({ peakPowerKw: 50, temperatureC: 28 });
    expect(edited(measured, (v) => { v.peakPowerKw = "101.5"; v.temperatureC = "-2"; })).toEqual({ peakPowerKw: 101.5, temperatureC: -2 });
  });

  it("changes, sets, and zeroes the cost, and a change of currency alone sends the cost again", () => {
    expect(edited(measured, (v) => { v.costAmount = "4500.5"; })).toEqual({ cost: { amount: 4500.5, currency: "LKR" } });
    expect(edited(workedOut, (v) => { v.costAmount = "900"; })).toEqual({ cost: { amount: 900, currency: "LKR" } });
    expect(edited(measured, (v) => { v.costAmount = "0"; })).toEqual({ cost: { amount: 0, currency: "LKR" } });
    expect(edited(measured, (v) => { v.currency = "USD"; })).toEqual({ cost: { amount: 4200, currency: "USD" } });
  });

  it("clears the named source with null, and sets a new one", () => {
    expect(edited(measured, (v) => { v.sourceName = ""; })).toEqual({ sourceName: null });
    expect(edited(workedOut, (v) => { v.sourceName = "Home wallbox"; })).toEqual({ sourceName: "Home wallbox" });
  });
});

describe("text in a number box", () => {
  it("is kept as typed so the server refuses it, instead of being read as 'clear'", () => {
    const edit = edited(measured, (v) => {
      v.odometer = "12k";
      v.endSocPercent = "eighty";
      v.costAmount = "a lot";
      v.batteryEnergyKwh = "plenty";
    });
    expect(edit).toEqual({ odometer: "12k", endSocPercent: "eighty", cost: { amount: "a lot", currency: "LKR" }, batteryEnergyKwh: "plenty" });
    expect(JSON.parse(JSON.stringify(edit)).endSocPercent).toBe("eighty");
  });
});
