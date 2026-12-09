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

import { useState, type FormEvent } from "react";
import { write } from "./api";
import { numberOrUndefined } from "./format";
import type { FieldIssue, Vehicle } from "./types";
import { Input, OtherIssues, issueFor } from "./ui";

const FIELDS = ["name", "make", "model", "year", "ratedCapacityKwh", "vin"];

/** Change a vehicle's details. The distance unit is not offered: it is fixed once records exist. */
export function VehicleEdit({ vehicle, onSaved }: { vehicle: Vehicle; onSaved: () => void }) {
  const [values, setValues] = useState({
    name: vehicle.name,
    make: vehicle.make,
    model: vehicle.model,
    year: String(vehicle.year),
    ratedCapacityKwh: vehicle.ratedCapacityWh ? String(vehicle.ratedCapacityWh / 1000) : "",
    vin: vehicle.vin ?? "",
  });
  const [issues, setIssues] = useState<FieldIssue[]>([]);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const set = (key: keyof typeof values) => (value: string) => setValues((v) => ({ ...v, [key]: value }));

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setFailure(null);
    try {
      const rated = numberOrUndefined(values.ratedCapacityKwh);
      const outcome = await write<Vehicle>("PATCH", `/vehicles/${vehicle.id}`, {
        name: values.name,
        make: values.make,
        model: values.model,
        year: Number(values.year),
        vin: values.vin.trim() === "" ? null : values.vin,
        ratedCapacityKwh: rated === undefined ? null : rated,
      });
      if (outcome.kind === "stored") onSaved();
      else if (outcome.kind === "invalid") setIssues(outcome.issues);
    } catch (error) {
      setFailure(error instanceof Error ? error.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card form" onSubmit={submit} noValidate>
      <header>
        <h2>Vehicle details</h2>
      </header>
      <p className="muted">
        The rated battery capacity is what lets the app work out the energy that reached the battery from the battery percentages, so a car that shows no energy can still be logged. It is on the car's spec sheet.
      </p>
      <div className="grid">
        <Input label="Name" value={values.name} onChange={set("name")} required error={issueFor(issues, "name")} />
        <Input label="Year" value={values.year} onChange={set("year")} type="number" inputMode="numeric" required error={issueFor(issues, "year")} />
        <Input label="Make" value={values.make} onChange={set("make")} required error={issueFor(issues, "make")} />
        <Input label="Model" value={values.model} onChange={set("model")} required error={issueFor(issues, "model")} />
        <Input label="Rated battery capacity" suffix="kWh" value={values.ratedCapacityKwh} onChange={set("ratedCapacityKwh")} type="number" step="0.1" inputMode="decimal" min="0" error={issueFor(issues, "ratedCapacityKwh")} hint="Usable capacity, as the manufacturer states it." />
        <Input label="VIN" value={values.vin} onChange={set("vin")} error={issueFor(issues, "vin")} hint="Optional. Used to check the VIN printed on service reports." />
      </div>
      <p className="muted small">Distance is measured in {vehicle.distanceUnit === "km" ? "kilometres" : "miles"}; that cannot be changed once records exist.</p>
      <OtherIssues issues={issues} shown={FIELDS} />
      {failure ? <div className="banner banner-error" role="alert">{failure}</div> : null}
      <div className="actions">
        <button type="submit" disabled={busy}>{busy ? "Saving…" : "Save"}</button>
        <button type="button" className="secondary" onClick={onSaved}>Cancel</button>
      </div>
    </form>
  );
}
