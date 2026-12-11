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

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { get, write } from "./api";
import { formatDateTime, formatDistance, formatKwh, formatMoney, formatNumber, inputToIso, nowForInput, numberOrUndefined } from "./format";
import { buildChargeEdit, isEmptyChargeEdit, isWorkedOut, valuesFromSession, type ChargeValues } from "./chargeEdit";
import type { ChargingSession, ChargingSource, FieldIssue, Reading, Vehicle, Warning } from "./types";
import { Card, Input, OtherIssues, Segmented, SuccessMark, WarningsPanel, issueFor } from "./ui";

const SHOWN = [
  "startedAt", "durationMinutes", "chargerEnergyKwh", "batteryEnergyKwh", "odometer", "category", "chargingType",
  "sourceName", "startSocPercent", "endSocPercent", "cost", "peakPowerKw", "temperatureC",
];

const empty = (): ChargeValues => ({
  startedAt: nowForInput(),
  durationMinutes: "",
  chargerEnergyKwh: "",
  batteryEnergyKwh: "",
  odometer: "",
  category: "",
  chargingType: "",
  sourceName: "",
  startSocPercent: "",
  endSocPercent: "",
  costAmount: "",
  currency: localStorage.getItem("currency") ?? "LKR",
  peakPowerKw: "",
  temperatureC: "",
});

/**
 * Logs a new charge, or, when given a saved one (`existing`), edits it: the same form, filled with the charge's values, saving only
 * what changed.
 */
export function ChargeForm({ vehicle, existing, onDone, onHistory }: { vehicle: Vehicle; existing?: ChargingSession | undefined; onDone: () => void; onHistory?: (() => void) | undefined }) {
  const editing = existing !== undefined;
  const [values, setValues] = useState<ChargeValues>(() => (existing ? valuesFromSession(existing, localStorage.getItem("currency") ?? "LKR") : empty()));
  const [sources, setSources] = useState<ChargingSource[]>([]);
  const [latest, setLatest] = useState<Reading | null>(null);
  const [issues, setIssues] = useState<FieldIssue[]>([]);
  const [warnings, setWarnings] = useState<Warning[] | null>(null);
  const [saved, setSaved] = useState<ChargingSession | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  // An edit shows every detail, including the cost and the energy into the battery.
  const [more, setMore] = useState(editing);

  useEffect(() => {
    get<ChargingSource[]>("/charging-sources/suggest?q=").then(setSources).catch(() => setSources([]));
    get<Reading[]>(`/vehicles/${vehicle.id}/odometer`)
      .then((r) => setLatest(r.length > 0 ? r[r.length - 1]! : null))
      .catch(() => setLatest(null));
  }, [vehicle.id, saved]);

  const set = (key: keyof ReturnType<typeof empty>) => (value: string) => setValues((v) => ({ ...v, [key]: value }));

  /** Picking a source the owner has used before fills in its category and usual type, unless already chosen. */
  function chooseSource(name: string) {
    setValues((v) => {
      const match = sources.find((s) => s.name.toLowerCase() === name.trim().toLowerCase());
      return {
        ...v,
        sourceName: name,
        category: v.category || match?.category || "",
        chargingType: v.chargingType || match?.defaultType || "",
      };
    });
  }

  const hints = useMemo(() => {
    const charger = numberOrUndefined(values.chargerEnergyKwh);
    const battery = numberOrUndefined(values.batteryEnergyKwh);
    const minutes = numberOrUndefined(values.durationMinutes);
    const start = numberOrUndefined(values.startSocPercent);
    const end = numberOrUndefined(values.endSocPercent);
    const capacityKwh = vehicle.ratedCapacityWh ? vehicle.ratedCapacityWh / 1000 : null;
    // When the car shows no energy, the app works it out from the two battery levels.
    const worked =
      battery === undefined && start !== undefined && end !== undefined && end > start && capacityKwh !== null
        ? `About ${formatNumber(((end - start) / 100) * capacityKwh)} kWh reached the battery (${end - start}% of ${formatNumber(capacityKwh)} kWh), worked out from the levels.`
        : undefined;
    const noCapacity = battery === undefined && start !== undefined && end !== undefined && end > start && capacityKwh === null;
    return {
      noCapacity,
      efficiency: charger && battery !== undefined && charger > 0 ? `Charging efficiency ${formatNumber((battery / charger) * 100)}% (battery ÷ charger)` : undefined,
      power: charger && minutes && minutes > 0 ? `Average power ${formatNumber(charger / (minutes / 60))} kW` : undefined,
      worked,
    };
  }, [values.chargerEnergyKwh, values.batteryEnergyKwh, values.durationMinutes, values.startSocPercent, values.endSocPercent, vehicle.ratedCapacityWh]);

  // The battery levels are required unless the energy into the battery is given directly.
  const levelsRequired = values.batteryEnergyKwh.trim() === '';

  function payload() {
    const optional = (key: "startSocPercent" | "endSocPercent" | "peakPowerKw" | "temperatureC") => {
      const n = numberOrUndefined(values[key]);
      return n === undefined ? {} : { [key]: n };
    };
    const cost = numberOrUndefined(values.costAmount);
    return {
      startedAt: inputToIso(values.startedAt),
      durationMinutes: numberOrUndefined(values.durationMinutes),
      chargerEnergyKwh: numberOrUndefined(values.chargerEnergyKwh),
      batteryEnergyKwh: numberOrUndefined(values.batteryEnergyKwh),
      odometer: numberOrUndefined(values.odometer),
      ...(values.category ? { category: values.category } : {}),
      ...(values.chargingType ? { chargingType: values.chargingType } : {}),
      ...(values.sourceName.trim() ? { sourceName: values.sourceName } : {}),
      ...optional("startSocPercent"),
      ...optional("endSocPercent"),
      ...optional("peakPowerKw"),
      ...optional("temperatureC"),
      ...(cost === undefined ? {} : { cost: { amount: cost, currency: values.currency } }),
    };
  }

  /** Saves an edit: only what changed goes to the server. */
  async function saveEdit(confirm: boolean) {
    if (!existing) return;
    const edit = buildChargeEdit(existing, values);
    if (isEmptyChargeEdit(edit)) {
      setFailure("Nothing has been changed, so there is nothing to save.");
      return;
    }
    setBusy(true);
    setFailure(null);
    try {
      const outcome = await write<ChargingSession>("PATCH", `/charging-sessions/${existing.id}`, edit, confirm);
      if (outcome.kind === "stored") {
        localStorage.setItem("currency", values.currency);
        setSaved(outcome.value);
        setWarnings(null);
        setIssues([]);
      } else if (outcome.kind === "needs_confirmation") {
        setWarnings(outcome.warnings);
        setIssues([]);
      } else {
        setWarnings(null);
        setIssues(outcome.issues);
        setMore(true);
      }
    } catch (error) {
      setFailure(error instanceof Error ? error.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  }

  async function save(confirm: boolean) {
    if (editing) return saveEdit(confirm);
    setBusy(true);
    setFailure(null);
    try {
      const outcome = await write<ChargingSession>("POST", `/vehicles/${vehicle.id}/charging-sessions`, payload(), confirm);
      if (outcome.kind === "stored") {
        localStorage.setItem("currency", values.currency);
        setSaved(outcome.value);
        setWarnings(null);
        setIssues([]);
      } else if (outcome.kind === "needs_confirmation") {
        setWarnings(outcome.warnings);
        setIssues([]);
      } else {
        setWarnings(null);
        setIssues(outcome.issues);
        // Show the optional fields if the problem is in one of them.
        if (outcome.issues.some((i) => ["batteryEnergyKwh", "cost", "peakPowerKw", "temperatureC"].includes(i.field))) setMore(true);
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

  if (saved && editing) {
    return (
      <Card title="Charge updated">
        <div className="banner banner-success" role="status">
          <SuccessMark />
          <p>
            <strong>{formatKwh(saved.chargerEnergyWh)}</strong> supplied by the charger (
            {saved.batteryEnergyBasis === "from_battery_level"
              ? `about ${formatKwh(saved.batteryEnergyWh)} into the battery, from the battery levels`
              : `${formatKwh(saved.batteryEnergyWh)} into the battery`}
            )
            {saved.sourceName ? ` at ${saved.sourceName}` : ""} on {formatDateTime(saved.startedAt)}, odometer {formatDistance(saved.odometer, vehicle.distanceUnit)}
            {saved.costMinor !== null && saved.currency ? `, ${formatMoney(saved.costMinor, saved.currency)}` : ""}. Your changes are saved.
          </p>
        </div>
        <div className="actions">
          <button type="button" onClick={onHistory ?? onDone}>
            View all charges
          </button>
          <button type="button" className="secondary" onClick={onDone}>
            Back to home
          </button>
        </div>
      </Card>
    );
  }

  if (saved) {
    return (
      <Card title="Charge saved">
        <div className="banner banner-success" role="status">
          <SuccessMark />
          <p>
            <strong>{formatKwh(saved.chargerEnergyWh)}</strong> supplied by the charger (
            {saved.batteryEnergyBasis === "from_battery_level"
              ? `about ${formatKwh(saved.batteryEnergyWh)} into the battery, from the battery levels`
              : `${formatKwh(saved.batteryEnergyWh)} into the battery`}
            )
            {saved.sourceName ? ` at ${saved.sourceName}` : ""} on {formatDateTime(saved.startedAt)}, odometer {formatDistance(saved.odometer, vehicle.distanceUnit)}
            {saved.costMinor !== null && saved.currency ? `, ${formatMoney(saved.costMinor, saved.currency)}` : ""}.
          </p>
        </div>
        <div className="actions">
          <button type="button" className="secondary" onClick={() => { setSaved(null); setValues(empty()); setMore(false); }}>
            Log another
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
        <h2>{editing ? "Edit charge" : "Log a charge"}</h2>
      </header>
      {editing ? (
        <p className="muted">Change what is wrong and save. Only what you change is saved.</p>
      ) : (
        <p className="muted">
          The energy the charger supplied gives your cost; the battery level before and after tells how much of it reached the battery.
          {latest ? ` Last odometer reading: ${formatDistance(latest.value, vehicle.distanceUnit)}.` : ""} <a href="#/charges">See all charges</a>.
        </p>
      )}
      <datalist id="charging-sources">
        {sources.map((s) => (
          <option key={s.id} value={s.name} />
        ))}
      </datalist>
      <div className="grid">
        <Input label="Started" type="datetime-local" value={values.startedAt} onChange={set("startedAt")} required error={issueFor(issues, "startedAt")} />
        <Input label="Duration" suffix="min" value={values.durationMinutes} onChange={set("durationMinutes")} type="number" inputMode="numeric" min="1" required error={issueFor(issues, "durationMinutes")} hint={hints.power} />
        <Input label="Energy supplied" suffix="kWh" value={values.chargerEnergyKwh} onChange={set("chargerEnergyKwh")} type="number" step="0.01" inputMode="decimal" min="0" required error={issueFor(issues, "chargerEnergyKwh")} hint="The kWh the charger says it supplied, like litres at a petrol pump: on its screen or in its app. This is the energy you pay for. Some is lost as heat, so slightly less reaches the battery." />
        <Input label="Battery level before" suffix="%" value={values.startSocPercent} onChange={set("startSocPercent")} type="number" inputMode="numeric" min="0" max="100" required={levelsRequired} error={issueFor(issues, "startSocPercent")} hint="As the car shows it before you plug in." />
        <Input label="Battery level after" suffix="%" value={values.endSocPercent} onChange={set("endSocPercent")} type="number" inputMode="numeric" min="0" max="100" required={levelsRequired} error={issueFor(issues, "endSocPercent")} hint={hints.noCapacity ? undefined : (hints.worked ?? "When the charge finished.")} />
        {hints.noCapacity ? <p className="note note-error" role="alert">This vehicle has no rated battery capacity, so the energy that reached the battery cannot be worked out. <a href="#/vehicle-edit">Add the capacity</a>, or enter the energy into the battery under the extra details.</p> : null}
        <Input label="Odometer" suffix={vehicle.distanceUnit} value={values.odometer} onChange={set("odometer")} type="number" inputMode="numeric" min="0" required placeholder={latest ? String(latest.value) : undefined} error={issueFor(issues, "odometer")} />
        <Input label="Where" value={values.sourceName} onChange={chooseSource} list="charging-sources" placeholder="Home wallbox, Network X…" hint="Optional. A name you have used before fills in the type for you." error={issueFor(issues, "sourceName")} />
        <Segmented
          label="Home or public"
          value={values.category}
          onChange={set("category")}
          required
          options={[
            { value: "home", label: "Home" },
            { value: "public", label: "Public" },
          ]}
          error={issueFor(issues, "category")}
        />
        <Segmented
          label="AC or DC"
          value={values.chargingType}
          onChange={set("chargingType")}
          required
          options={[
            { value: "AC", label: "AC (slow)" },
            { value: "DC", label: "DC (fast)" },
          ]}
          error={issueFor(issues, "chargingType")}
        />
      </div>

      <button type="button" className="link" onClick={() => setMore((m) => !m)} aria-expanded={more}>
        {more ? "Hide" : "Add"} cost, energy into the battery and other details
      </button>
      {more ? (
        <div className="grid form-section">
          <Input label="Energy into the battery" suffix="kWh" value={values.batteryEnergyKwh} onChange={set("batteryEnergyKwh")} type="number" step="0.01" inputMode="decimal" min="0" error={issueFor(issues, "batteryEnergyKwh")} hint={hints.efficiency ?? (editing && existing && isWorkedOut(existing) ? "Worked out from the battery levels. Type an energy only if your car shows one; it is then recorded as measured." : editing ? "Empty it to have it worked out from the battery levels instead." : "Only if your car shows it. Leave empty otherwise and it is worked out from the battery levels.")} />
          <Input label="Cost" value={values.costAmount} onChange={set("costAmount")} type="number" step="0.01" inputMode="decimal" min="0" hint="Enter 0 for a free charge; leave empty if unknown." error={issueFor(issues, "cost") ?? issueFor(issues, "cost.amount")} />
          <Input label="Currency" value={values.currency} onChange={(v) => set("currency")(v.toUpperCase())} hint="3-letter code, e.g. LKR." error={issueFor(issues, "cost.currency")} />
          <Input label="Peak power" suffix="kW" value={values.peakPowerKw} onChange={set("peakPowerKw")} type="number" step="0.1" inputMode="decimal" error={issueFor(issues, "peakPowerKw")} />
          <Input label="Outside temperature" suffix="°C" value={values.temperatureC} onChange={set("temperatureC")} type="number" step="0.5" inputMode="decimal" error={issueFor(issues, "temperatureC")} />
        </div>
      ) : null}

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
            {busy ? "Saving…" : editing ? "Save changes" : "Save charge"}
          </button>
          {editing ? (
            <button type="button" className="secondary" onClick={onHistory ?? onDone} disabled={busy}>
              Cancel
            </button>
          ) : null}
        </div>
      )}
    </form>
  );
}
