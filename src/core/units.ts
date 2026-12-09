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

export type DistanceUnit = "km" | "mi";

export const DISTANCE_UNITS: readonly DistanceUnit[] = ["km", "mi"];

/** Label for a distance in the vehicle's unit. */
export function distanceLabel(unit: DistanceUnit): string {
  return unit;
}

/** Label for energy per 100 distance units, for example "kWh/100 km". */
export function efficiencyLabel(unit: DistanceUnit): string {
  return `kWh/100 ${unit}`;
}
