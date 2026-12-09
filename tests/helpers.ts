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

import { createApp, type App } from "../src/app.js";
import type { AttachmentStore, RegisterVehicleInput, Vehicle, WriteResult } from "../src/core/index.js";

const apps: App[] = [];

/** A fresh in-memory application with a controllable clock and predictable ids. */
export async function testApp(
  options: { attachmentStore?: AttachmentStore } = {},
): Promise<App & { setNow(iso: string): void }> {
  let counter = 0;
  let now = "2026-03-01T00:00:00.000Z";
  const app = await createApp({
    filename: ":memory:",
    newId: () => `id-${++counter}`,
    now: () => now,
    ...(options.attachmentStore ? { attachmentStore: options.attachmentStore } : {}),
  });
  apps.push(app);
  return Object.assign(app, {
    setNow(iso: string) {
      now = iso;
    },
  });
}

export async function closeTestApps(): Promise<void> {
  while (apps.length) await apps.pop()!.close();
}

export const validVehicle: RegisterVehicleInput = {
  name: "Family EV",
  make: "BYD",
  model: "Atto 3",
  year: 2024,
  powertrain: "EV",
};

export function registerVehicle(app: App, overrides: Partial<RegisterVehicleInput> = {}): Promise<Vehicle> {
  return app.vehicles.register({ ...validVehicle, ...overrides });
}

/** Unwraps a stored write or fails the test with the warnings that blocked it. */
export function stored<T>(result: WriteResult<T>): T {
  if (result.status !== "stored") {
    throw new Error(`Expected a stored write, got warnings: ${result.warnings.map((w) => w.code).join(", ")}`);
  }
  return result.value;
}
