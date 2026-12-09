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

import { NotFoundError } from "./errors.js";
import type { NextDueEntry, UnitOfWork } from "./ports.js";
import type { Settings } from "./settings.js";
import { datePart } from "./vehicle-rules.js";

const MS_PER_DAY = 86_400_000;

export type DueStatus = "upcoming" | "due_soon" | "overdue";
/** Which of the two next-due values decided the status. */
export type DueBasis = "distance" | "date";

export interface DueReading {
  /** UTC ISO timestamp. */
  recordedAt: string;
  value: number;
}

export type DueSettings = Pick<
  Settings,
  "dueSoonDistance" | "dueSoonDays" | "staleOdometerDays" | "dueEstimateMinReadings" | "dueEstimateWindowDays"
>;

export interface DueContext {
  /** Today's date, YYYY-MM-DD. */
  today: string;
  /** The vehicle's odometer readings, oldest first. */
  readings: DueReading[];
  settings: DueSettings;
}

export type DueEstimate =
  | { kind: "estimated"; averagePerDay: number; daysToDue: number; estimatedDate: string }
  | { kind: "insufficient"; reason: "not_enough_readings" | "no_recent_distance" };

export interface ExpectedDue {
  date: string;
  /** "date" is the garage's next-due date; "distance_estimate" is our estimate for the due distance. */
  basis: "date" | "distance_estimate";
}

export interface DueItem {
  workTypeId: string;
  workTypeName: string;
  /** The visit that gave this next-due value. */
  serviceRecordId: string;
  visitDate: string;
  nextDueOdometer: number | null;
  nextDueDate: string | null;
  status: DueStatus;
  /** The value that decided the status; null when neither can be evaluated yet. */
  decidedBy: DueBasis | null;
  /** Negative once the due odometer has been passed. Null without a due odometer or any reading. */
  distanceRemaining: number | null;
  /** Negative once the due date has passed. Null without a due date. */
  daysRemaining: number | null;
  /** True when the latest odometer reading is old or missing, so distance remaining may be wrong. */
  distanceMayBeOutOfDate: boolean;
  /** An estimate, never a fact: when the due distance is likely to be reached. */
  estimate: DueEstimate | null;
  expectedDue: ExpectedDue | null;
}

export interface SupersededDueItem {
  workTypeId: string;
  workTypeName: string;
  serviceRecordId: string;
  visitDate: string;
  nextDueOdometer: number | null;
  nextDueDate: string | null;
  /** The visit whose next-due value replaced this one. */
  supersededBy: string;
}

export interface DueList {
  /** Current due items, most urgent first. */
  items: DueItem[];
  superseded: SupersededDueItem[];
  /** How many current items are overdue or due soon. */
  badge: number;
}

// ---- date arithmetic -----------------------------------------------------------------------

function dayNumber(date: string): number {
  return Date.parse(`${date}T00:00:00Z`) / MS_PER_DAY;
}

/** Whole days from `from` to `to` (YYYY-MM-DD); negative when `to` is earlier. */
export function daysBetween(from: string, to: string): number {
  return Math.round(dayNumber(to) - dayNumber(from));
}

export function addDays(date: string, days: number): string {
  return new Date((dayNumber(date) + days) * MS_PER_DAY).toISOString().slice(0, 10);
}

// ---- evaluation ----------------------------------------------------------------------------

const RANK: Record<DueStatus, number> = { upcoming: 0, due_soon: 1, overdue: 2 };

function distanceStatus(remaining: number, settings: DueSettings): DueStatus {
  if (remaining < 0) return "overdue";
  return remaining <= settings.dueSoonDistance ? "due_soon" : "upcoming";
}

function dateStatus(daysRemaining: number, settings: DueSettings): DueStatus {
  if (daysRemaining < 0) return "overdue";
  return daysRemaining <= settings.dueSoonDays ? "due_soon" : "upcoming";
}

/**
 * Estimates when a distance will be reached from the vehicle's recent average distance per day.
 * It needs enough readings in the recent period, and some distance actually driven.
 */
export function estimateTimeToDistance(remaining: number, ctx: DueContext): DueEstimate {
  const windowStart = addDays(ctx.today, -ctx.settings.dueEstimateWindowDays);
  const recent = ctx.readings.filter((r) => {
    const day = datePart(r.recordedAt);
    return day >= windowStart && day <= ctx.today;
  });
  if (recent.length < ctx.settings.dueEstimateMinReadings) return { kind: "insufficient", reason: "not_enough_readings" };

  const first = recent[0]!;
  const last = recent[recent.length - 1]!;
  const days = (Date.parse(last.recordedAt) - Date.parse(first.recordedAt)) / MS_PER_DAY;
  const distance = last.value - first.value;
  if (days <= 0 || distance <= 0) return { kind: "insufficient", reason: "no_recent_distance" };

  const averagePerDay = distance / days;
  const daysToDue = Math.ceil(remaining / averagePerDay);
  return { kind: "estimated", averagePerDay, daysToDue, estimatedDate: addDays(ctx.today, daysToDue) };
}

export interface DueValues {
  workTypeId: string;
  workTypeName: string;
  serviceRecordId: string;
  visitDate: string;
  nextDueOdometer: number | null;
  nextDueDate: string | null;
}

/**
 * Works out the status of one due item (spec: service-due). The status is the most urgent of
 * what the due odometer and the due date say, and the result states which one decided it.
 */
export function evaluateDueItem(values: DueValues, ctx: DueContext): DueItem {
  const latest = ctx.readings.length > 0 ? ctx.readings[ctx.readings.length - 1]! : null;

  const distanceRemaining =
    values.nextDueOdometer !== null && latest !== null ? values.nextDueOdometer - latest.value : null;
  const daysRemaining = values.nextDueDate !== null ? daysBetween(ctx.today, values.nextDueDate) : null;

  const candidates: Array<{ basis: DueBasis; status: DueStatus }> = [];
  if (distanceRemaining !== null) candidates.push({ basis: "distance", status: distanceStatus(distanceRemaining, ctx.settings) });
  if (daysRemaining !== null) candidates.push({ basis: "date", status: dateStatus(daysRemaining, ctx.settings) });

  // Most urgent wins; on a tie the distance counts, as it is what the garage's due odometer is about.
  let decided: { basis: DueBasis; status: DueStatus } | null = null;
  for (const candidate of candidates) {
    if (decided === null || RANK[candidate.status] > RANK[decided.status]) decided = candidate;
  }

  const distanceMayBeOutOfDate =
    values.nextDueOdometer !== null &&
    (latest === null || daysBetween(datePart(latest.recordedAt), ctx.today) > ctx.settings.staleOdometerDays);

  const estimate =
    distanceRemaining !== null && distanceRemaining > 0 ? estimateTimeToDistance(distanceRemaining, ctx) : null;

  // The earlier of the garage's date and our estimate for the distance is when to expect it.
  let expectedDue: ExpectedDue | null = null;
  const estimatedDate = estimate?.kind === "estimated" ? estimate.estimatedDate : null;
  if (values.nextDueDate !== null && (estimatedDate === null || values.nextDueDate <= estimatedDate)) {
    expectedDue = { date: values.nextDueDate, basis: "date" };
  } else if (estimatedDate !== null) {
    expectedDue = { date: estimatedDate, basis: "distance_estimate" };
  }

  return {
    ...values,
    status: decided?.status ?? "upcoming",
    decidedBy: decided?.basis ?? null,
    distanceRemaining,
    daysRemaining,
    distanceMayBeOutOfDate,
    estimate,
    expectedDue,
  };
}

function daysUntil(item: DueItem): number {
  const fromDate = item.daysRemaining ?? Number.POSITIVE_INFINITY;
  const fromEstimate = item.estimate?.kind === "estimated" ? item.estimate.daysToDue : Number.POSITIVE_INFINITY;
  return Math.min(fromDate, fromEstimate);
}

/** Most urgent first: overdue, then due soon, then upcoming; soonest within each. */
export function compareUrgency(a: DueItem, b: DueItem): number {
  if (RANK[a.status] !== RANK[b.status]) return RANK[b.status] - RANK[a.status];
  const byTime = daysUntil(a) - daysUntil(b);
  if (byTime !== 0 && !Number.isNaN(byTime)) return byTime;
  const byDistance = (a.distanceRemaining ?? Number.POSITIVE_INFINITY) - (b.distanceRemaining ?? Number.POSITIVE_INFINITY);
  if (byDistance !== 0 && !Number.isNaN(byDistance)) return byDistance;
  return a.workTypeName.localeCompare(b.workTypeName);
}

/**
 * For each work type, the most recent visit with a next-due value is its current due item
 * and earlier ones are superseded. A visit without a next-due value changes nothing.
 */
export function selectCurrent(entries: NextDueEntry[]): { current: NextDueEntry[]; superseded: SupersededDueItem[] } {
  const newestFirst = [...entries].sort(
    (a, b) => b.visitDate.localeCompare(a.visitDate) || b.recordCreatedAt.localeCompare(a.recordCreatedAt),
  );
  const current = new Map<string, NextDueEntry>();
  const superseded: SupersededDueItem[] = [];
  for (const entry of newestFirst) {
    const winner = current.get(entry.workTypeId);
    if (winner === undefined) {
      current.set(entry.workTypeId, entry);
    } else {
      superseded.push({
        workTypeId: entry.workTypeId,
        workTypeName: entry.workTypeName,
        serviceRecordId: entry.serviceRecordId,
        visitDate: entry.visitDate,
        nextDueOdometer: entry.nextDueOdometer,
        nextDueDate: entry.nextDueDate,
        supersededBy: winner.serviceRecordId,
      });
    }
  }
  return { current: [...current.values()], superseded };
}

export interface DueServiceDeps {
  uow: UnitOfWork;
  getSettings: () => Promise<Settings>;
  now: () => string;
}

export function createDueService(deps: DueServiceDeps) {
  return {
    /**
     * The vehicle's current due items, most urgent first, with the superseded ones listed
     * separately and a badge count of items that are overdue or due soon.
     */
    async list(vehicleId: string): Promise<DueList> {
      const settings = await deps.getSettings();
      const today = datePart(deps.now());

      const { entries, readings } = await deps.uow.run(async (repos) => {
        if (!(await repos.vehicles.findById(vehicleId))) throw new NotFoundError("Vehicle", vehicleId);
        return {
          entries: await repos.serviceRecords.nextDueEntries(vehicleId),
          readings: (await repos.odometer.listByVehicle(vehicleId)).map((r) => ({
            recordedAt: r.recordedAt,
            value: r.value,
          })),
        };
      });

      const { current, superseded } = selectCurrent(entries);
      const ctx: DueContext = { today, readings, settings };
      const items = current
        .map((entry) =>
          evaluateDueItem(
            {
              workTypeId: entry.workTypeId,
              workTypeName: entry.workTypeName,
              serviceRecordId: entry.serviceRecordId,
              visitDate: entry.visitDate,
              nextDueOdometer: entry.nextDueOdometer,
              nextDueDate: entry.nextDueDate,
            },
            ctx,
          ),
        )
        .sort(compareUrgency);

      return {
        items,
        superseded,
        badge: items.filter((item) => item.status !== "upcoming").length,
      };
    },
  };
}

export type DueService = ReturnType<typeof createDueService>;
