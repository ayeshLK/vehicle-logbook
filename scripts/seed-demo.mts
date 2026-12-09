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

// Fills a separate demo database with about six months of invented data, so the screens can be
// reviewed without typing anything in. Usage: npm run seed:demo  (writes to ./demo-data)
import { rmSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { createApp } from "../src/app.js";

const dir = resolve(process.argv[2] ?? "demo-data");
rmSync(dir, { recursive: true, force: true });
mkdirSync(dir, { recursive: true });
const app = await createApp({ filename: resolve(dir, "vehicle.db") });

// A small fixed-seed generator, so the demo is the same every time.
let state = 42;
const rand = () => ((state = (state * 1664525 + 1013904223) % 4294967296) / 4294967296);
const between = (lo: number, hi: number) => lo + rand() * (hi - lo);
const round = (n: number, d = 2) => Math.round(n * 10 ** d) / 10 ** d;
const must = <T,>(r: { status: string; value?: T }): T => {
  if (r.status !== "stored") throw new Error(`Not stored: ${JSON.stringify(r)}`);
  return r.value as T;
};
const yes = { confirm: true };

const vehicle = await app.vehicles.register({
  name: "Family EV", make: "BYD", model: "Atto 3", year: 2024, powertrain: "EV", ratedCapacityKwh: 60.5, vin: "LC0CE4CB2R1000123",
});
const id = vehicle.id;

await app.metrics.update("12V battery voltage", { lowerLimit: 12.2 });

const start = new Date("2026-06-01T00:00:00Z");
const end = new Date("2026-12-08T00:00:00Z");
let odometer = 4200;
let soc = 82;
let day = 0;
let sessions = 0;
let checks = 0;

const iso = (d: Date, hour: number, minute = 0) => {
  const x = new Date(d);
  x.setUTCHours(hour, minute, 0, 0);
  return x.toISOString();
};
const serviceDays = new Set(["2026-07-20", "2026-11-20"]);

for (let d = new Date(start); d <= end; d.setUTCDate(d.getUTCDate() + 1), day++) {
  const key = d.toISOString().slice(0, 10);
  const progress = day / 190;

  // Monday morning: weekly check. The 12V battery sags a little, and the cells drift apart slowly.
  if (d.getUTCDay() === 1) {
    // Now and then the check is taken just after driving, while the car is still "on": the 12V reads high.
    const awake = checks % 6 === 4;
    const v12 = awake ? round(between(13.4, 13.7)) : round(12.82 - 0.4 * progress + between(-0.04, 0.04));
    const pack = round(355 + soc * 0.62 + between(-1, 1), 1);
    must(await app.measurements.weeklyCheck(id, { recordedAt: iso(d, 8), odometer, socPercent: Math.round(soc), voltage12V: v12, twelveVoltRestState: awake ? "not_at_rest" : "at_rest", packVoltage: pack }, yes));
    const spread = 0.008 + 0.02 * progress + between(0, 0.004);
    const mid = 3.28 + soc * 0.0009;
    await app.measurements.record(id, { metric: "minimum cell voltage", observedAt: iso(d, 8, 5), value: round(mid - spread / 2, 3), odometer, socPercent: Math.round(soc), source: "own check", restState: "at_rest" });
    await app.measurements.record(id, { metric: "maximum cell voltage", observedAt: iso(d, 8, 5), value: round(mid + spread / 2, 3), odometer, socPercent: Math.round(soc), source: "own check", restState: "at_rest" });
    checks++;
  }

  // The day's driving.
  const distance = Math.round(d.getUTCDay() === 0 || d.getUTCDay() === 6 ? between(10, 70) : between(25, 55));
  odometer += distance;
  const winter = 1 + 0.12 * Math.sin((day / 190) * Math.PI); // colder, slightly thirstier mid-period
  soc -= distance * 0.25 * winter;

  if (serviceDays.has(key)) {
    const second = key === "2026-11-20";
    const keyValues = [
      { key: "12V battery voltage", value: second ? "12.5" : "12.7", unit: "V" },
      { key: "minimum cell voltage", value: second ? "3.305" : "3.312", unit: "V" },
      { key: "maximum cell voltage", value: second ? "3.331" : "3.320", unit: "V" },
      { key: "coolant level", value: "OK" },
      { key: "front left camber", value: second ? "-0.6" : "-0.7", unit: "deg", group: "wheel alignment", phase: "after" },
      { key: "front left camber", value: second ? "-1.3" : "-1.6", unit: "deg", group: "wheel alignment", phase: "before" },
      { key: "front left toe", value: second ? "0.05" : "0.04", unit: "deg", group: "wheel alignment", phase: "after" },
      { key: "front left toe", value: second ? "0.21" : "0.18", unit: "deg", group: "wheel alignment", phase: "before" },
    ];
    const visit = must<{ id: string }>(
      await app.serviceRecords.record(
        id,
        {
          date: key, odometer, provider: "BYD Colombo", jobNumber: second ? "J-2218" : "J-1042", serviceAdvisor: "N. Perera", technician: "S. Silva",
          socPercent: Math.round(soc), reportVin: "LC0CE4CB2R1000123",
          workTypes: [
            { name: "service", nextDueOdometer: odometer + 10000, nextDueDate: `${Number(key.slice(0, 4)) + 1}${key.slice(4)}` },
            { name: "wheel alignment", nextDueOdometer: second ? odometer + 700 : odometer + 3500 },
          ],
          cost: { amount: second ? 21500 : 0, currency: "LKR" },
          notes: second ? "Rear brake pads at 60%. Topped up wiper fluid." : "First free service. Software update applied.",
          keyValues,
        },
        yes,
      ),
    );
    await app.serviceRecords.attachments.add(visit.id, {
      fileName: second ? "job-card-J-2218.pdf" : "job-card-J-1042.pdf",
      mediaType: "application/pdf",
      bytes: new TextEncoder().encode("%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n"),
    });
  }

  // Evening: charge when the battery is getting low, and now and then at a public fast charger.
  const needsHome = soc < 42;
  const publicTrip = day % 17 === 9;
  if (needsHome || publicTrip) {
    const fast = publicTrip && !needsHome;
    const target = fast ? 80 : between(82, 92);
    const from = Math.max(5, soc);
    const delta = target - from;
    const batteryKwh = round((delta / 100) * 60.5 * 0.97, 2); // what actually reached the battery: only used to size the charger figure
    const chargerKwh = round(batteryKwh / (fast ? 0.93 : between(0.86, 0.9)), 2);
    const minutes = Math.round(fast ? delta * 0.55 : (chargerKwh / 7.2) * 60);
    must(
      await app.charging.record(
        id,
        {
          startedAt: iso(d, 19, fast ? 20 : 0), durationMinutes: minutes, chargerEnergyKwh: chargerKwh, odometer,
          category: fast ? "public" : "home", chargingType: fast ? "DC" : "AC", sourceName: fast ? (day % 2 ? "Network X" : "Mall fast charger") : "Home wallbox",
          startSocPercent: Math.round(from), endSocPercent: Math.round(target), ...(fast ? { peakPowerKw: round(between(55, 78), 1) } : {}),
          cost: { amount: round(chargerKwh * (fast ? 88 : 31), 2), currency: "LKR" },
        },
        yes,
      ),
    );
    soc = target;
    sessions++;
  }
}

// A second, lightly used car and a sold one, so the vehicle dashboard has more than one card.
const city = await app.vehicles.register({ name: "City runabout", make: "Nissan", model: "Leaf", year: 2021, powertrain: "EV", ratedCapacityKwh: 40 });
let cityOdo = 31800;
for (let w = 0; w < 6; w++) {
  const date = new Date("2026-10-26T08:00:00Z");
  date.setUTCDate(date.getUTCDate() + w * 7);
  cityOdo += Math.round(between(60, 140));
  must(await app.measurements.weeklyCheck(city.id, { recordedAt: date.toISOString(), odometer: cityOdo, socPercent: Math.round(between(35, 90)), voltage12V: round(between(12.5, 12.8)), twelveVoltRestState: "at_rest" }, yes));
}
must(await app.serviceRecords.record(city.id, { date: "2026-09-02", odometer: 31400, provider: "Nissan Rajagiriya", workTypes: [{ name: "service", nextDueOdometer: cityOdo + 400 }], cost: { amount: 14200, currency: "LKR" } }, yes));

const old = await app.vehicles.register({ name: "First EV", make: "Nissan", model: "Leaf", year: 2018, powertrain: "EV", ratedCapacityKwh: 30 });
must(await app.measurements.weeklyCheck(old.id, { recordedAt: "2025-03-03T08:00:00Z", odometer: 58200, socPercent: 64 }, yes));
must(await app.vehicles.close(old.id, { status: "sold", date: "2025-06-30" }, yes));

await app.metrics.promoteKey("front left camber", { lowerLimit: -1.5, upperLimit: -0.2 });
await app.metrics.promoteKey("front left toe", { upperLimit: 0.15 });

console.log(`Demo data written to ${dir}`);
console.log(`Odometer ${odometer} km, ${checks} weekly checks, ${sessions} charging sessions, 2 service visits, plus two more vehicles.`);
await app.close();
