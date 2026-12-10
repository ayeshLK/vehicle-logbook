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

// Editing a saved charging session: filling the form from the session, and turning the form back into only what changed. Kept free of
// React so it can be tested on its own. Sending only the changes keeps an edit from overwriting a value the owner did not touch, and,
// for the energy into the battery, from changing how that energy was determined by accident.
import { inputToIso, isoToInput } from "./format.js";
import { textChange, typedNumber, type Numeric } from "./serviceEdit.js";
import type { ChargingSession } from "./types.js";

/** The charge form's values, all text. */
export interface ChargeValues {
  startedAt: string;
  durationMinutes: string;
  chargerEnergyKwh: string;
  batteryEnergyKwh: string;
  odometer: string;
  category: string;
  chargingType: string;
  sourceName: string;
  startSocPercent: string;
  endSocPercent: string;
  costAmount: string;
  currency: string;
  peakPowerKw: string;
  temperatureC: string;
}

/** The body of an edit: only the values that changed. A number box that holds text keeps it as typed, so the server can refuse it. */
export interface ChargeEdit {
  startedAt?: string;
  durationMinutes?: Numeric;
  chargerEnergyKwh?: Numeric;
  /** A number records the energy as measured; null works it out again from the battery levels. */
  batteryEnergyKwh?: Numeric | null;
  odometer?: Numeric;
  category?: string;
  chargingType?: string;
  sourceName?: string | null;
  startSocPercent?: Numeric | null;
  endSocPercent?: Numeric | null;
  cost?: { amount: Numeric; currency: string } | null;
  peakPowerKw?: Numeric | null;
  temperatureC?: Numeric | null;
}

const kwh = (wh: number) => String(wh / 1000);
const text = (n: number | null) => (n === null ? "" : String(n));

/** The form's starting values for editing a saved charge. `defaultCurrency` is used when the charge has no cost. */
export function valuesFromSession(session: ChargingSession, defaultCurrency: string): ChargeValues {
  return {
    startedAt: isoToInput(session.startedAt),
    durationMinutes: String(session.durationMinutes),
    chargerEnergyKwh: kwh(session.chargerEnergyWh),
    // A worked-out energy is left out of the box: filling it in would turn it into a "measured" one the moment the charge is saved.
    batteryEnergyKwh: session.batteryEnergyBasis === "measured" ? kwh(session.batteryEnergyWh) : "",
    odometer: String(session.odometer),
    category: session.category,
    chargingType: session.chargingType,
    sourceName: session.sourceName ?? "",
    startSocPercent: text(session.startSocPercent),
    endSocPercent: text(session.endSocPercent),
    costAmount: session.costMinor === null ? "" : String(session.costMinor / 100),
    currency: session.currency ?? defaultCurrency,
    peakPowerKw: session.peakPowerW === null ? "" : kwh(session.peakPowerW),
    temperatureC: text(session.temperatureC),
  };
}

/** A required number: the typed number when it differs from the saved one, the text itself when it is not a number, nothing when empty. */
function required(typed: string, same: (n: number) => boolean): Numeric | undefined {
  const value = typedNumber(typed);
  if (value === undefined) return undefined;
  return typeof value === "string" || !same(value) ? value : undefined;
}

/** An optional number: undefined when unchanged, null when it was cleared. */
function optional(typed: string, saved: number | null, same: (n: number) => boolean): Numeric | null | undefined {
  const value = typedNumber(typed);
  if (value === undefined) return saved === null ? undefined : null;
  if (typeof value === "string") return value;
  return saved !== null && same(value) ? undefined : value;
}

/** Turns the form back into the changes it holds compared with the saved charge. Empty when nothing changed. */
export function buildChargeEdit(session: ChargingSession, values: ChargeValues): ChargeEdit {
  const edit: ChargeEdit = {};

  // The time box shows the saved time to the minute, so compare at that precision: a saved time with seconds is not a change.
  if (values.startedAt !== isoToInput(session.startedAt) && values.startedAt.trim() !== "") edit.startedAt = inputToIso(values.startedAt);

  const duration = required(values.durationMinutes, (n) => n === session.durationMinutes);
  if (duration !== undefined) edit.durationMinutes = duration;
  const charger = required(values.chargerEnergyKwh, (n) => Math.round(n * 1000) === session.chargerEnergyWh);
  if (charger !== undefined) edit.chargerEnergyKwh = charger;
  const odometer = required(values.odometer, (n) => n === session.odometer);
  if (odometer !== undefined) edit.odometer = odometer;

  if (values.category !== "" && values.category !== session.category) edit.category = values.category;
  if (values.chargingType !== "" && values.chargingType !== session.chargingType) edit.chargingType = values.chargingType;

  const typedSource = values.sourceName.trim();
  if (typedSource.toLowerCase() !== (session.sourceName ?? "").trim().toLowerCase()) edit.sourceName = typedSource === "" ? null : typedSource;

  // The energy into the battery. A worked-out figure stays worked out unless a number is typed; a measured one is left alone unless
  // it is changed (a new number) or emptied (null: worked out again from the battery levels).
  const battery = typedNumber(values.batteryEnergyKwh);
  if (session.batteryEnergyBasis === "measured") {
    if (battery === undefined) edit.batteryEnergyKwh = null;
    else if (typeof battery === "string" || Math.round(battery * 1000) !== session.batteryEnergyWh) edit.batteryEnergyKwh = battery;
  } else if (battery !== undefined) {
    edit.batteryEnergyKwh = battery;
  }

  const start = optional(values.startSocPercent, session.startSocPercent, (n) => n === session.startSocPercent);
  if (start !== undefined) edit.startSocPercent = start;
  const end = optional(values.endSocPercent, session.endSocPercent, (n) => n === session.endSocPercent);
  if (end !== undefined) edit.endSocPercent = end;
  const peak = optional(values.peakPowerKw, session.peakPowerW, (n) => Math.round(n * 1000) === session.peakPowerW);
  if (peak !== undefined) edit.peakPowerKw = peak;
  const temperature = optional(values.temperatureC, session.temperatureC, (n) => n === session.temperatureC);
  if (temperature !== undefined) edit.temperatureC = temperature;

  const amount = typedNumber(values.costAmount);
  const currency = values.currency.trim().toUpperCase();
  if (amount === undefined) {
    if (session.costMinor !== null) edit.cost = null;
  } else if (typeof amount === "string" || Math.round(amount * 100) !== session.costMinor || currency !== (session.currency ?? "")) {
    edit.cost = { amount, currency: values.currency };
  }

  return edit;
}

export const isEmptyChargeEdit = (edit: ChargeEdit) => Object.keys(edit).length === 0;

/** Whether the session's battery energy was worked out from the battery levels, not read from the car. */
export const isWorkedOut = (session: ChargingSession) => session.batteryEnergyBasis === "from_battery_level";
