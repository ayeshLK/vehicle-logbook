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

/** Case- and spacing-insensitive form of a name, used to find earlier uses of the same one. */
export function nameKey(name: string): string {
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}

/** The form of a service key/value key used to find earlier uses of the same key. */
export const keyKey = nameKey;

/** The numeric value of a text such as "5.2", or null when the text is not a plain number. */
export function parseNumericValue(text: string): number | null {
  const trimmed = text.trim();
  return /^[-+]?(\d+(\.\d+)?|\.\d+)$/.test(trimmed) ? Number(trimmed) : null;
}

/** The timestamp a visit's readings are stamped with: noon UTC on the visit date. */
export function visitTimestamp(date: string): string {
  return `${date}T12:00:00.000Z`;
}
