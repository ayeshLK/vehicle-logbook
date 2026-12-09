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
import { Input, OtherIssues, Segmented, issueFor } from "./ui";

const FIELDS = ["name", "make", "model", "year", "distanceUnit", "ratedCapacityKwh", "vin", "powertrain"];

export function VehicleSetup({ first, onCreated }: { first: boolean; onCreated: (vehicle: Vehicle) => void }) {
  const [values, setValues] = useState({ name: "", make: "", model: "", year: String(new Date().getFullYear()), distanceUnit: "km", ratedCapacityKwh: "", vin: "" });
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
      const outcome = await write<Vehicle>("POST", "/vehicles", {
        name: values.name,
        make: values.make,
        model: values.model,
        year: Number(values.year),
        powertrain: "EV",
        distanceUnit: values.distanceUnit,
        ...(values.vin.trim() ? { vin: values.vin } : {}),
        ...(rated === undefined ? {} : { ratedCapacityKwh: rated }),
      });
      if (outcome.kind === "stored") onCreated(outcome.value);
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
        <h2>{first ? "Add your vehicle" : "Add another vehicle"}</h2>
      </header>
      {first ? (
        <>
          <p className="muted">Start with the basics. Everything else (charges, services, readings) is recorded against this vehicle.</p>
          <p className="muted small">
            Moving from another installation? <a href="#/data">Import a full export</a> instead.
          </p>
        </>
      ) : null}
      <div className="grid">
        <Input label="Name" value={values.name} onChange={set("name")} required error={issueFor(issues, "name")} placeholder="Family EV" />
        <Input label="Year" value={values.year} onChange={set("year")} type="number" inputMode="numeric" required error={issueFor(issues, "year")} />
        <Input label="Make" value={values.make} onChange={set("make")} required error={issueFor(issues, "make")} placeholder="BYD" />
        <Input label="Model" value={values.model} onChange={set("model")} required error={issueFor(issues, "model")} placeholder="Atto 3" />
        <Segmented
          label="Distance unit"
          value={values.distanceUnit}
          onChange={set("distanceUnit")}
          options={[
            { value: "km", label: "Kilometres" },
            { value: "mi", label: "Miles" },
          ]}
          hint="Cannot be changed once you have recorded distances."
          error={issueFor(issues, "distanceUnit")}
        />
        <Input
          label="Rated battery capacity"
          suffix="kWh"
          value={values.ratedCapacityKwh}
          onChange={set("ratedCapacityKwh")}
          type="number"
          step="0.1"
          inputMode="decimal"
          hint="Optional, but it improves efficiency figures."
          error={issueFor(issues, "ratedCapacityKwh")}
        />
        <Input label="VIN" value={values.vin} onChange={set("vin")} hint="Optional. Used to check the VIN printed on service reports." error={issueFor(issues, "vin")} />
      </div>
      <OtherIssues issues={issues} shown={FIELDS} />
      {failure ? (
        <div className="banner banner-error" role="alert">
          {failure}
        </div>
      ) : null}
      <div className="actions">
        <button type="submit" disabled={busy}>
          {busy ? "Saving…" : "Add vehicle"}
        </button>
      </div>
    </form>
  );
}
