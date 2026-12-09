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

import { useEffect, useState, type FormEvent } from "react";
import { get, write } from "./api";
import { formatDate, formatDistance, inputToIso, nowForInput, numberOrUndefined } from "./format";
import type { FieldIssue, Reading, Vehicle, Warning } from "./types";
import { Card, Input, OtherIssues, Segmented, SuccessMark, WarningsPanel, issueFor } from "./ui";

interface Saved {
  reading: Reading;
  measurements: Array<{ value: number; unit: string }>;
}

const SHOWN = ["recordedAt", "odometer", "socPercent", "voltage12V", "twelveVoltRestState", "packVoltage"];

const empty = () => ({ recordedAt: nowForInput(), odometer: "", socPercent: "", voltage12V: "", twelveVoltRestState: "", packVoltage: "" });

export function WeeklyCheck({ vehicle, onDone }: { vehicle: Vehicle; onDone: () => void }) {
  const [values, setValues] = useState(empty);
  const [latest, setLatest] = useState<Reading | null>(null);
  const [issues, setIssues] = useState<FieldIssue[]>([]);
  const [warnings, setWarnings] = useState<Warning[] | null>(null);
  const [saved, setSaved] = useState<Saved | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const set = (key: keyof ReturnType<typeof empty>) => (value: string) => setValues((v) => ({ ...v, [key]: value }));

  useEffect(() => {
    get<Reading[]>(`/vehicles/${vehicle.id}/odometer`)
      .then((readings) => setLatest(readings.length > 0 ? readings[readings.length - 1]! : null))
      .catch(() => setLatest(null));
  }, [vehicle.id, saved]);

  function payload() {
    const soc = numberOrUndefined(values.socPercent);
    const twelve = numberOrUndefined(values.voltage12V);
    const pack = numberOrUndefined(values.packVoltage);
    return {
      recordedAt: inputToIso(values.recordedAt),
      odometer: values.odometer.trim() === "" ? undefined : Number(values.odometer),
      ...(soc === undefined ? {} : { socPercent: soc }),
      ...(twelve === undefined ? {} : { voltage12V: twelve }),
      ...(values.twelveVoltRestState && twelve !== undefined ? { twelveVoltRestState: values.twelveVoltRestState } : {}),
      ...(pack === undefined ? {} : { packVoltage: pack }),
    };
  }

  async function save(confirm: boolean) {
    setBusy(true);
    setFailure(null);
    try {
      const outcome = await write<Saved>("POST", `/vehicles/${vehicle.id}/weekly-check`, payload(), confirm);
      if (outcome.kind === "stored") {
        setSaved(outcome.value);
        setWarnings(null);
        setIssues([]);
      } else if (outcome.kind === "needs_confirmation") {
        setWarnings(outcome.warnings);
        setIssues([]);
      } else {
        setWarnings(null);
        setIssues(outcome.issues);
      }
    } catch (error) {
      setFailure(error instanceof Error ? error.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    void save(false);
  }

  if (saved) {
    const unit = vehicle.distanceUnit;
    return (
      <Card title="Weekly check saved">
        <div className="banner banner-success" role="status">
          <SuccessMark />
          <p>
            Odometer <strong>{formatDistance(saved.reading.value, unit)}</strong> on {formatDate(saved.reading.recordedAt)}
            {saved.reading.socPercent !== null ? `, battery ${saved.reading.socPercent}%` : ""}.
            {saved.measurements.length > 0
              ? ` Also saved: ${saved.measurements.map((m) => `${m.value} ${m.unit}`).join(", ")}.`
              : ""}
          </p>
        </div>
        <div className="actions">
          <button type="button" className="secondary" onClick={() => { setSaved(null); setValues(empty()); }}>
            Add another
          </button>
          <button type="button" onClick={onDone}>
            Back to home
          </button>
        </div>
      </Card>
    );
  }

  return (
    <form className="card form" onSubmit={submit} noValidate>
      <header>
        <h2>Weekly check</h2>
      </header>
      <p className="muted">
        Odometer and battery level are what make efficiency figures work. The voltage readings are optional.
        {latest ? ` Last reading: ${formatDistance(latest.value, vehicle.distanceUnit)} on ${formatDate(latest.recordedAt)}.` : ""}
      </p>
      <div className="grid">
        <Input label="When" type="datetime-local" value={values.recordedAt} onChange={set("recordedAt")} required error={issueFor(issues, "recordedAt")} />
        <Input
          label="Odometer"
          suffix={vehicle.distanceUnit}
          value={values.odometer}
          onChange={set("odometer")}
          type="number"
          inputMode="numeric"
          min="0"
          required
          placeholder={latest ? String(latest.value) : undefined}
          error={issueFor(issues, "odometer")}
        />
        <Input
          label="Battery level"
          suffix="%"
          value={values.socPercent}
          onChange={set("socPercent")}
          type="number"
          inputMode="numeric"
          min="0"
          max="100"
          hint="As the car's display shows it."
          error={issueFor(issues, "socPercent")}
        />
        <div />
        <Input label="12V battery" suffix="V" value={values.voltage12V} onChange={set("voltage12V")} type="number" step="0.01" inputMode="decimal" error={issueFor(issues, "voltage12V")} />
        <Segmented
          label="Car at rest for the 12V reading?"
          value={values.twelveVoltRestState}
          onChange={set("twelveVoltRestState")}
          options={[
            { value: "", label: "Not recorded" },
            { value: "at_rest", label: "At rest" },
            { value: "not_at_rest", label: "In use" },
          ]}
          hint="A 12V reading only means something when the car has been idle."
          error={issueFor(issues, "twelveVoltRestState")}
        />
        <Input
          label="Pack voltage"
          suffix="V"
          value={values.packVoltage}
          onChange={set("packVoltage")}
          type="number"
          step="0.1"
          inputMode="decimal"
          hint="Saved with the battery level above."
          error={issueFor(issues, "packVoltage")}
        />
      </div>
      <OtherIssues issues={issues} shown={SHOWN} />
      {failure ? (
        <div className="banner banner-error" role="alert">
          {failure}
        </div>
      ) : null}
      {warnings ? (
        <WarningsPanel warnings={warnings} busy={busy} onEdit={() => setWarnings(null)} onConfirm={() => void save(true)} />
      ) : (
        <div className="actions">
          <button type="submit" disabled={busy}>
            {busy ? "Saving…" : "Save weekly check"}
          </button>
        </div>
      )}
    </form>
  );
}
