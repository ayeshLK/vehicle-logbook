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

import type { DistanceUnit } from "./types.js";

const number = new Intl.NumberFormat("en", { maximumFractionDigits: 1 });
const whole = new Intl.NumberFormat("en", { maximumFractionDigits: 0 });
const energy = new Intl.NumberFormat("en", { maximumFractionDigits: 2 });

export const formatNumber = (n: number) => number.format(n);
export const formatWhole = (n: number) => whole.format(n);

export const formatDistance = (n: number, unit: DistanceUnit) => `${whole.format(n)} ${unit}`;

/** Watt-hours as kWh. */
export const formatKwh = (wh: number) => `${energy.format(wh / 1000)} kWh`;

export function formatDate(isoOrDate: string): string {
  const date = isoOrDate.length === 10 ? new Date(`${isoOrDate}T12:00:00`) : new Date(isoOrDate);
  return date.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

export function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

/** "today", "yesterday" or "n days ago". */
export function daysAgo(iso: string, now = new Date()): string {
  const days = Math.floor((now.getTime() - new Date(iso).getTime()) / 86_400_000);
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  return `${days} days ago`;
}

/** Minor units of a currency as an amount, with two decimals. */
export function formatMoney(minor: number, currency: string): string {
  return `${currency} ${(minor / 100).toLocaleString("en", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** A value for a datetime-local input, in the browser's own time zone. */
export function nowForInput(): string {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
}

/** The value a datetime-local input shows for an ISO (UTC) timestamp: local time, to the minute. The reverse of inputToIso. */
export function isoToInput(iso: string): string {
  const d = new Date(iso);
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
}

/** The ISO (UTC) timestamp for a datetime-local input value. */
export function inputToIso(value: string): string {
  return new Date(value).toISOString();
}

/** A number typed into a form, or undefined when the box is empty. NaN is kept so the server can refuse it. */
export function numberOrUndefined(text: string): number | undefined {
  const t = text.trim();
  return t === "" ? undefined : Number(t);
}
