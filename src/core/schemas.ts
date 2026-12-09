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

import { z } from "zod";

/** A state of charge as the vehicle shows it: a whole percent. */
export const socSchema = z
  .number({ error: "state of charge must be a number" })
  .int("state of charge must be a whole percent")
  .min(0, "state of charge must be between 0 and 100")
  .max(100, "state of charge must be between 0 and 100");

/**
 * A cost as an amount and a currency code. Amounts are converted to minor units with two
 * decimals (18,500.50 is 1850050), which suits LKR and most currencies.
 */
export const costSchema = z.object({
  amount: z.number({ error: "cost amount is required" }).min(0, "cost cannot be negative"),
  currency: z
    .string({ error: "currency is required" })
    .regex(/^[A-Za-z]{3}$/, "currency must be a 3-letter code")
    .transform((v) => v.toUpperCase()),
});

export function amountToMinor(amount: number): number {
  return Math.round(amount * 100);
}
