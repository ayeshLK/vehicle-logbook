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

/** A condition the owner may confirm and proceed past (odometer jump, SOC order, duplicates, ...). */
export interface Warning {
  code: string;
  message: string;
  details?: Record<string, string | number | null>;
}

export interface WriteOptions {
  /** Repeat a call that returned needs_confirmation with confirm set to store it despite the warnings. */
  confirm?: boolean;
}

/**
 * Warned writes are not stored until the caller repeats the call with confirm set.
 * The web UI and the agent interface share this contract, so neither can skip a warning silently.
 */
export type WriteResult<T> =
  | { status: "stored"; value: T; confirmedWarnings: Warning[] }
  | { status: "needs_confirmation"; warnings: Warning[] };
