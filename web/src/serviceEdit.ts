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

// Editing a saved service visit: filling the form from the visit, and turning the form back into only what changed. Kept free of
// React so it can be tested on its own. Sending only the changes keeps an edit from overwriting a field the owner did not touch.
import { numberOrUndefined } from "./format.js";
import type { ServiceRecord } from "./types.js";

/** The visit's own fields, as the form holds them: all text. */
export interface VisitFields {
  date: string;
  odometer: string;
  provider: string;
  jobNumber: string;
  serviceAdvisor: string;
  technician: string;
  reportVin: string;
  socPercent: string;
  costAmount: string;
  currency: string;
  notes: string;
}

export interface SelectedType {
  name: string;
  nextDueOdometer: string;
  nextDueDate: string;
}

/** One reading row. A row for a saved reading carries its id; a row added while editing does not. */
export interface Row {
  id: number;
  key: string;
  value: string;
  unit: string;
  group: string;
  phase: string;
  more: boolean;
  readingId?: string | undefined;
}

/** A number box keeps what was typed when it is not a number, so the server can refuse it instead of it being read as "clear". */
export type Numeric = number | string;

export interface ReadingUpdate {
  id: string;
  key?: string;
  value?: string;
  unit?: string | null;
  group?: string | null;
  phase?: string | null;
}

export interface ReadingAddition {
  key: string;
  value: string;
  unit?: string;
  group?: string;
  phase?: string;
}

/** The body of an edit: only the visit fields that changed, and the readings changed, added and removed. */
export interface ServiceEdit {
  date?: string;
  odometer?: Numeric;
  provider?: string;
  workTypes?: Array<string | { name: string; nextDueOdometer?: Numeric; nextDueDate?: string }>;
  socPercent?: Numeric | null;
  notes?: string | null;
  jobNumber?: string | null;
  serviceAdvisor?: string | null;
  technician?: string | null;
  reportVin?: string | null;
  cost?: { amount: Numeric; currency: string } | null;
  readings?: { update?: ReadingUpdate[]; add?: ReadingAddition[]; remove?: string[] };
}

export interface FilledForm {
  visit: VisitFields;
  types: SelectedType[];
  rows: Row[];
  /** The id to give the next row the owner adds. */
  nextRow: number;
}

/** The form's starting values for editing a saved visit. `defaultCurrency` is used when the visit has no cost. */
export function formFromRecord(record: ServiceRecord, defaultCurrency: string): FilledForm {
  const rows: Row[] = record.keyValues.map((kv, index) => ({
    id: index + 1,
    readingId: kv.id,
    key: kv.key,
    value: kv.valueText,
    unit: kv.unit ?? "",
    group: kv.groupLabel ?? "",
    phase: kv.phase ?? "",
    more: kv.groupLabel !== null || kv.phase !== null,
  }));
  return {
    visit: {
      date: record.date,
      odometer: String(record.odometer),
      provider: record.provider,
      jobNumber: record.jobNumber ?? "",
      serviceAdvisor: record.serviceAdvisor ?? "",
      technician: record.technician ?? "",
      reportVin: record.reportVin ?? "",
      socPercent: record.socPercent === null ? "" : String(record.socPercent),
      costAmount: record.costMinor === null ? "" : String(record.costMinor / 100),
      currency: record.currency ?? defaultCurrency,
      notes: record.notes ?? "",
    },
    types: record.workTypes.map((w) => ({
      name: w.name,
      nextDueOdometer: w.nextDueOdometer === null ? "" : String(w.nextDueOdometer),
      nextDueDate: w.nextDueDate ?? "",
    })),
    rows,
    nextRow: rows.length + 1,
  };
}

/** A number as typed: a number when it is one, the text itself otherwise (see Numeric). */
export function typedNumber(text: string): Numeric | undefined {
  const n = numberOrUndefined(text);
  if (n === undefined) return undefined;
  return Number.isNaN(n) ? text.trim() : n;
}

/** Optional text: undefined when unchanged, otherwise the trimmed new text, or null when it was cleared. */
export function textChange(saved: string | null, typed: string): string | null | undefined {
  const next = typed.trim();
  if (next === (saved ?? "").trim()) return undefined;
  return next === "" ? null : next;
}

/** A work type reduced to what matters for telling whether the list changed. */
function workTypeKey(name: string, odometer: number | null | undefined, date: string | null | undefined): string {
  return JSON.stringify([name.trim().toLowerCase(), Number.isNaN(odometer) ? "NaN" : (odometer ?? null), date || null]);
}

export interface BuiltEdit {
  edit: ServiceEdit;
  /** For the n-th changed reading, the id of the form row it came from, so a message can be shown beside that row. */
  updateRowIds: number[];
  /** The same for the n-th added reading. */
  addRowIds: number[];
}

/** Turns the form back into the changes it holds compared with the saved visit. Empty when nothing changed. */
export function buildEdit(record: ServiceRecord, visit: VisitFields, types: SelectedType[], rows: Row[]): BuiltEdit {
  const edit: ServiceEdit = {};

  if (visit.date !== record.date) edit.date = visit.date;
  const odometer = typedNumber(visit.odometer);
  if (odometer !== undefined && odometer !== record.odometer) edit.odometer = odometer;
  if (visit.provider.trim() !== record.provider) edit.provider = visit.provider;

  const jobNumber = textChange(record.jobNumber, visit.jobNumber);
  if (jobNumber !== undefined) edit.jobNumber = jobNumber;
  const advisor = textChange(record.serviceAdvisor, visit.serviceAdvisor);
  if (advisor !== undefined) edit.serviceAdvisor = advisor;
  const technician = textChange(record.technician, visit.technician);
  if (technician !== undefined) edit.technician = technician;
  const reportVin = textChange(record.reportVin, visit.reportVin);
  if (reportVin !== undefined) edit.reportVin = reportVin;

  if (visit.notes !== (record.notes ?? "")) edit.notes = visit.notes.trim() === "" ? null : visit.notes;

  const soc = typedNumber(visit.socPercent);
  if (soc === undefined) {
    if (record.socPercent !== null) edit.socPercent = null;
  } else if (soc !== record.socPercent) {
    edit.socPercent = soc;
  }

  const amount = typedNumber(visit.costAmount);
  const currency = visit.currency.trim().toUpperCase();
  if (amount === undefined) {
    if (record.costMinor !== null) edit.cost = null;
  } else if (typeof amount === "string" || Math.round(amount * 100) !== record.costMinor || currency !== (record.currency ?? "")) {
    edit.cost = { amount, currency: visit.currency };
  }

  const savedTypes = record.workTypes.map((w) => workTypeKey(w.name, w.nextDueOdometer, w.nextDueDate)).sort();
  const formTypes = types.map((t) => workTypeKey(t.name, numberOrUndefined(t.nextDueOdometer), t.nextDueDate)).sort();
  if (JSON.stringify(savedTypes) !== JSON.stringify(formTypes)) {
    edit.workTypes = types.map((t) => {
      const odo = typedNumber(t.nextDueOdometer);
      if (odo === undefined && !t.nextDueDate) return t.name;
      return { name: t.name, ...(odo === undefined ? {} : { nextDueOdometer: odo }), ...(t.nextDueDate ? { nextDueDate: t.nextDueDate } : {}) };
    });
  }

  const saved = new Map(record.keyValues.map((kv) => [kv.id, kv]));
  const present = new Set<string>();
  const update: ReadingUpdate[] = [];
  const add: ReadingAddition[] = [];
  const updateRowIds: number[] = [];
  const addRowIds: number[] = [];
  for (const row of rows) {
    const kv = row.readingId === undefined ? undefined : saved.get(row.readingId);
    if (kv) {
      present.add(kv.id);
      const change: ReadingUpdate = { id: kv.id };
      if (row.key.trim() !== kv.key) change.key = row.key;
      if (row.value.trim() !== kv.valueText.trim()) change.value = row.value;
      const unit = textChange(kv.unit, row.unit);
      if (unit !== undefined) change.unit = unit;
      const group = textChange(kv.groupLabel, row.group);
      if (group !== undefined) change.group = group;
      if ((row.phase || null) !== kv.phase) change.phase = row.phase || null;
      // A saved reading whose boxes were emptied is sent as it is, so the server refuses it with a message,
      // instead of the reading being dropped without the owner asking for that (removing is done with the remove button).
      if (Object.keys(change).length > 1) {
        update.push(change);
        updateRowIds.push(row.id);
      }
    } else if (row.key.trim() !== "" || row.value.trim() !== "") {
      add.push({
        key: row.key,
        value: row.value,
        ...(row.unit.trim() ? { unit: row.unit } : {}),
        ...(row.group.trim() ? { group: row.group } : {}),
        ...(row.phase ? { phase: row.phase } : {}),
      });
      addRowIds.push(row.id);
    }
  }
  const remove = record.keyValues.filter((kv) => !present.has(kv.id)).map((kv) => kv.id);
  if (update.length > 0 || add.length > 0 || remove.length > 0) {
    edit.readings = { ...(update.length > 0 ? { update } : {}), ...(add.length > 0 ? { add } : {}), ...(remove.length > 0 ? { remove } : {}) };
  }

  return { edit, updateRowIds, addRowIds };
}

export const isEmptyEdit = (edit: ServiceEdit) => Object.keys(edit).length === 0;

/**
 * Where a server message about a reading belongs. The server names a field like `readings.update.0.value`; this finds the form row
 * that reading came from, and the box it concerns.
 */
export function rowForIssue(field: string, built: BuiltEdit): { rowId: number; box: string } | null {
  const match = /^readings\.(update|add)\.(\d+)\.(\w+)$/.exec(field);
  if (!match) return null;
  const rowId = (match[1] === "update" ? built.updateRowIds : built.addRowIds)[Number(match[2])];
  return rowId === undefined ? null : { rowId, box: match[3]! };
}
