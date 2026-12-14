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

import { useEffect, useRef, useState, type FormEvent } from "react";
import { REQUEST_FAILED, get, write } from "./api";
import { formatDate, formatDistance, formatMoney, numberOrUndefined } from "./format";
import type { FieldIssue, ServiceRecord, ServiceSuggestions, Vehicle, Warning } from "./types";
import { Card, Input, OtherIssues, Segmented, SuccessMark, Textarea, WarningsPanel, issueFor } from "./ui";
import { buildEdit, formFromRecord, isEmptyEdit, rowForIssue, type BuiltEdit, type Row, type SelectedType, type VisitFields } from "./serviceEdit";

const MAX_FILE_BYTES = 20 * 1024 * 1024;

/** Common readings in a garage report. Adding one fills in the key and unit so it charts automatically. */
const QUICK_KEYS: Array<{ label: string; key: string; unit: string }> = [
  { label: "12V battery", key: "12V battery voltage", unit: "V" },
  { label: "Pack voltage", key: "HV battery voltage", unit: "V" },
  { label: "Min cell voltage", key: "min cell voltage", unit: "V" },
  { label: "Max cell voltage", key: "max cell voltage", unit: "V" },
];

interface UploadResult {
  name: string;
  error: string | null;
}

const today = () => {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 10);
};

const emptyVisit = (): VisitFields => ({
  date: today(),
  odometer: "",
  provider: "",
  jobNumber: "",
  serviceAdvisor: "",
  technician: "",
  reportVin: "",
  socPercent: "",
  costAmount: "",
  currency: localStorage.getItem("currency") ?? "LKR",
  notes: "",
});

/** Browsers often leave the type of a HEIC photo empty; fall back on the file extension. */
function mediaTypeOf(file: File): string {
  if (file.type) return file.type;
  const ext = file.name.split(".").pop()?.toLowerCase();
  return ext === "heic" ? "image/heic" : ext === "heif" ? "image/heif" : ext === "pdf" ? "application/pdf" : "application/octet-stream";
}

function sizeLabel(bytes: number): string {
  return bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

async function uploadFile(recordId: string, file: File): Promise<string | null> {
  try {
    const response = await fetch(`/api/service-records/${recordId}/attachments?filename=${encodeURIComponent(file.name)}`, {
      method: "POST",
      headers: { "content-type": mediaTypeOf(file) },
      body: file,
    });
    if (response.ok) return null;
    const data = (await response.json().catch(() => null)) as { issues?: FieldIssue[]; message?: string } | null;
    return data?.issues?.[0]?.message ?? data?.message ?? `The server answered ${response.status}.`;
  } catch {
    return REQUEST_FAILED;
  }
}

/**
 * Records a new visit, or, when given a saved one (`existing`), edits it: the same form, filled with the visit's values, saving only what
 * changed. Documents are not changed in an edit.
 */
export function ServiceForm({ vehicle, existing, onDone, onHistory }: { vehicle: Vehicle; existing?: ServiceRecord | undefined; onDone: () => void; onHistory: () => void }) {
  const editing = existing !== undefined;
  const [initial] = useState(() => (existing ? formFromRecord(existing, localStorage.getItem("currency") ?? "LKR") : null));
  const built = useRef<BuiltEdit | null>(null);
  const [visit, setVisit] = useState<VisitFields>(() => initial?.visit ?? emptyVisit());
  const [types, setTypes] = useState<SelectedType[]>(() => initial?.types ?? []);
  const [customType, setCustomType] = useState("");
  const [rows, setRows] = useState<Row[]>(() => initial?.rows ?? []);
  const [files, setFiles] = useState<File[]>([]);
  const [suggestions, setSuggestions] = useState<ServiceSuggestions>({ providers: [], keys: [], workTypes: [] });
  const [issues, setIssues] = useState<FieldIssue[]>([]);
  const [warnings, setWarnings] = useState<Warning[] | null>(null);
  const [saved, setSaved] = useState<{ record: ServiceRecord; uploads: UploadResult[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [nextRow, setNextRow] = useState(() => initial?.nextRow ?? 1);

  useEffect(() => {
    get<ServiceSuggestions>("/service-suggestions?q=").then(setSuggestions).catch(() => undefined);
  }, [saved]);

  const set = (key: keyof ReturnType<typeof emptyVisit>) => (value: string) => setVisit((v) => ({ ...v, [key]: value }));

  // ---- work types ----

  const isSelected = (name: string) => types.some((t) => t.name.toLowerCase() === name.toLowerCase());

  function toggleType(name: string) {
    setTypes((current) =>
      isSelected(name)
        ? current.filter((t) => t.name.toLowerCase() !== name.toLowerCase())
        : [...current, { name, nextDueOdometer: "", nextDueDate: "" }],
    );
  }

  function addCustomType() {
    const name = customType.trim().replace(/\s+/g, " ");
    if (!name) return;
    if (!isSelected(name)) setTypes((current) => [...current, { name, nextDueOdometer: "", nextDueDate: "" }]);
    setCustomType("");
  }

  function updateType(name: string, patch: Partial<SelectedType>) {
    setTypes((current) => current.map((t) => (t.name === name ? { ...t, ...patch } : t)));
  }

  // ---- key/value rows ----

  function addRow(preset?: { key: string; unit: string }) {
    setRows((current) => {
      if (preset && current.some((r) => r.key.toLowerCase() === preset.key.toLowerCase())) return current;
      return [...current, { id: nextRow, key: preset?.key ?? "", value: "", unit: preset?.unit ?? "", group: "", phase: "", more: false }];
    });
    setNextRow((n) => n + 1);
  }

  const updateRow = (id: number, patch: Partial<Row>) => setRows((current) => current.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  const removeRow = (id: number) => setRows((current) => current.filter((r) => r.id !== id));

  // ---- files ----

  function addFiles(list: FileList | null) {
    if (!list) return;
    setFiles((current) => [...current, ...Array.from(list)]);
  }

  const oversized = files.filter((f) => f.size > MAX_FILE_BYTES);

  // ---- submit ----

  function payload() {
    const cost = numberOrUndefined(visit.costAmount);
    const soc = numberOrUndefined(visit.socPercent);
    const kept = rows.filter((r) => r.key.trim() !== "" || r.value.trim() !== "");
    return {
      date: visit.date,
      odometer: visit.odometer.trim() === "" ? undefined : Number(visit.odometer),
      provider: visit.provider,
      workTypes: types.map((t) => {
        const odo = numberOrUndefined(t.nextDueOdometer);
        if (odo === undefined && !t.nextDueDate) return t.name;
        return {
          name: t.name,
          ...(odo === undefined ? {} : { nextDueOdometer: odo }),
          ...(t.nextDueDate ? { nextDueDate: t.nextDueDate } : {}),
        };
      }),
      ...(visit.jobNumber.trim() ? { jobNumber: visit.jobNumber } : {}),
      ...(visit.serviceAdvisor.trim() ? { serviceAdvisor: visit.serviceAdvisor } : {}),
      ...(visit.technician.trim() ? { technician: visit.technician } : {}),
      ...(visit.reportVin.trim() ? { reportVin: visit.reportVin } : {}),
      ...(soc === undefined ? {} : { socPercent: soc }),
      ...(cost === undefined ? {} : { cost: { amount: cost, currency: visit.currency } }),
      ...(visit.notes.trim() ? { notes: visit.notes } : {}),
      keyValues: kept.map((r) => ({
        key: r.key,
        value: r.value,
        ...(r.unit.trim() ? { unit: r.unit } : {}),
        ...(r.group.trim() ? { group: r.group } : {}),
        ...(r.phase ? { phase: r.phase } : {}),
      })),
    };
  }

  /** Saves an edit: only what changed goes to the server, which applies it completely or not at all. */
  async function saveEdit(confirm: boolean) {
    if (!existing) return;
    const next = buildEdit(existing, visit, types, rows);
    built.current = next;
    if (isEmptyEdit(next.edit)) {
      setFailure("Nothing has been changed, so there is nothing to save.");
      return;
    }
    setBusy(true);
    setFailure(null);
    try {
      const outcome = await write<ServiceRecord>("PATCH", `/service-records/${existing.id}`, next.edit, confirm);
      if (outcome.kind === "needs_confirmation") {
        setWarnings(outcome.warnings);
        setIssues([]);
      } else if (outcome.kind === "invalid") {
        setWarnings(null);
        setIssues(outcome.issues);
      } else {
        localStorage.setItem("currency", visit.currency);
        setSaved({ record: outcome.value, uploads: [] });
        setWarnings(null);
        setIssues([]);
      }
    } catch (error) {
      setFailure(error instanceof Error ? error.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  }

  async function save(confirm: boolean) {
    if (editing) return saveEdit(confirm);
    if (oversized.length > 0) {
      setFailure(`${oversized.map((f) => f.name).join(", ")} ${oversized.length === 1 ? "is" : "are"} over the 20 MB limit. Remove ${oversized.length === 1 ? "it" : "them"} to continue.`);
      return;
    }
    setBusy(true);
    setFailure(null);
    try {
      const outcome = await write<ServiceRecord>("POST", `/vehicles/${vehicle.id}/service-records`, payload(), confirm);
      if (outcome.kind === "needs_confirmation") {
        setWarnings(outcome.warnings);
        setIssues([]);
      } else if (outcome.kind === "invalid") {
        setWarnings(null);
        setIssues(outcome.issues);
      } else {
        localStorage.setItem("currency", visit.currency);
        // The record is saved first; documents follow, one at a time, so a failed file never loses the visit.
        const uploads: UploadResult[] = [];
        for (const file of files) uploads.push({ name: file.name, error: await uploadFile(outcome.value.id, file) });
        setSaved({ record: outcome.value, uploads });
        setWarnings(null);
        setIssues([]);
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

  // ---- saved ----

  if (saved && editing) {
    const { record } = saved;
    return (
      <Card title="Service updated">
        <div className="banner banner-success" role="status">
          <SuccessMark />
          <p>
            <strong>{record.workTypes.map((w) => w.name).join(", ")}</strong> at {record.provider} on {formatDate(record.date)}, odometer{" "}
            {formatDistance(record.odometer, vehicle.distanceUnit)}
            {record.costMinor !== null && record.currency ? `, ${formatMoney(record.costMinor, record.currency)}` : ""}. Your changes are saved.
          </p>
        </div>
        <div className="actions">
          <button type="button" onClick={onHistory}>
            View service history
          </button>
          <button type="button" className="secondary" onClick={onDone}>
            Back to home
          </button>
        </div>
      </Card>
    );
  }

  if (saved) {
    const { record, uploads } = saved;
    const failed = uploads.filter((u) => u.error);
    return (
      <Card title="Service saved">
        <div className="banner banner-success" role="status">
          <SuccessMark />
          <p>
            <strong>{record.workTypes.map((w) => w.name).join(", ")}</strong> at {record.provider} on {formatDate(record.date)}, odometer{" "}
            {formatDistance(record.odometer, vehicle.distanceUnit)}
            {record.costMinor !== null && record.currency ? `, ${formatMoney(record.costMinor, record.currency)}` : ""}.
            {record.keyValues.length > 0 ? ` ${record.keyValues.length} garage reading${record.keyValues.length === 1 ? "" : "s"} saved.` : ""}
            {uploads.length > 0 && failed.length === 0 ? ` ${uploads.length} document${uploads.length === 1 ? "" : "s"} attached.` : ""}
          </p>
        </div>
        {failed.length > 0 ? (
          <div className="banner banner-error" role="alert">
            <strong>{failed.length === 1 ? "One document" : `${failed.length} documents`} could not be attached.</strong> The visit itself is saved.
            <ul>
              {failed.map((u) => (
                <li key={u.name}>
                  {u.name}: {u.error}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {record.workTypes.some((w) => w.nextDueOdometer !== null || w.nextDueDate !== null) ? (
          <p className="muted small">The next-due values you gave now appear under What's due on the home screen.</p>
        ) : null}
        <div className="actions">
          <button type="button" className="secondary" onClick={() => { setSaved(null); setVisit(emptyVisit()); setTypes([]); setRows([]); setFiles([]); }}>
            Record another
          </button>
          <button type="button" className="secondary" onClick={onHistory}>
            View service history
          </button>
          <button type="button" onClick={onDone}>
            Back to home
          </button>
        </div>
      </Card>
    );
  }

  // ---- form ----

  // A new visit's messages name readings by position; an edit's name the changed or added reading, which the helper maps back to its row.
  const rowIssue = (row: Row, index: number, field: string) => {
    if (!editing) return issueFor(issues, `keyValues.${index}.${field}`);
    const hit = issues.find((i) => {
      const at = built.current ? rowForIssue(i.field, built.current) : null;
      return at !== null && at.rowId === row.id && at.box === field;
    });
    return hit?.message;
  };
  const shown = ["date", "odometer", "provider", "workTypes", "jobNumber", "serviceAdvisor", "technician", "reportVin", "socPercent", "cost", "notes"];
  const otherShown = (field: string) => shown.includes(field) || field.startsWith("keyValues.") || field.startsWith("readings.") || field.startsWith("workTypes.") || field.startsWith("cost.");

  return (
    <form className="card form" onSubmit={submit} noValidate>
      <header>
        <h2>{editing ? "Edit service visit" : "Record a service"}</h2>
      </header>
      {editing ? (
        <p className="muted">Change what is wrong and save. Only what you change is saved. The documents attached to this visit are not changed here.</p>
      ) : (
        <p className="muted">One visit can cover several jobs, such as a service and a wheel alignment. Everything except the date, odometer, station and what was done is optional.</p>
      )}

      <datalist id="providers">{suggestions.providers.map((p) => <option key={p} value={p} />)}</datalist>
      <datalist id="keys">{suggestions.keys.map((k) => <option key={k} value={k} />)}</datalist>

      <div className="grid">
        <Input label="Date" type="date" value={visit.date} onChange={set("date")} required error={issueFor(issues, "date")} />
        <Input label="Odometer" suffix={vehicle.distanceUnit} value={visit.odometer} onChange={set("odometer")} type="number" inputMode="numeric" min="0" required error={issueFor(issues, "odometer")} />
        <Input label="Service station" value={visit.provider} onChange={set("provider")} list="providers" required placeholder="BYD Colombo" error={issueFor(issues, "provider")} hint="A station you have used before is suggested." />
        <Input label="Job number" value={visit.jobNumber} onChange={set("jobNumber")} error={issueFor(issues, "jobNumber")} hint="From the job card. It also helps catch a visit entered twice." />
        <Input label="Service advisor" value={visit.serviceAdvisor} onChange={set("serviceAdvisor")} error={issueFor(issues, "serviceAdvisor")} />
        <Input label="Technician" value={visit.technician} onChange={set("technician")} error={issueFor(issues, "technician")} />
        <Input label="Battery level at the visit" suffix="%" value={visit.socPercent} onChange={set("socPercent")} type="number" inputMode="numeric" min="0" max="100" error={issueFor(issues, "socPercent")} hint="From the report. Voltages are shown next to it." />
        <Input label="VIN on the report" value={visit.reportVin} onChange={set("reportVin")} error={issueFor(issues, "reportVin")} hint={vehicle.vin ? "Checked against your registered VIN." : undefined} />
        <Input label="Total cost" value={visit.costAmount} onChange={set("costAmount")} type="number" step="0.01" inputMode="decimal" min="0" error={issueFor(issues, "cost") ?? issueFor(issues, "cost.amount")} hint="Enter 0 for a free service; leave empty if unknown." />
        <Input label="Currency" value={visit.currency} onChange={(v) => set("currency")(v.toUpperCase())} error={issueFor(issues, "cost.currency")} hint="3-letter code, e.g. LKR." />
      </div>

      <section className="form-section" aria-labelledby="work-heading">
        <div className="section-head">
          <h3 id="work-heading">What was done <span className="required">*</span></h3>
          <p className="muted small">Tap everything that applies. For each one, add the garage's next-due reading or date so it appears under What's due.</p>
        </div>
        <div className="chips">
          {Array.from(new Set([...suggestions.workTypes, ...types.map((t) => t.name)])).map((name) => (
            <button key={name} type="button" className="chip-toggle" aria-pressed={isSelected(name)} onClick={() => toggleType(name)}>
              {name}
            </button>
          ))}
        </div>
        <div className="inline-add">
          <input
            aria-label="Add another kind of work"
            placeholder="Another kind of work, e.g. tyre replacement"
            value={customType}
            onChange={(e) => setCustomType(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                addCustomType();
              }
            }}
          />
          <button type="button" className="secondary" onClick={addCustomType}>Add</button>
        </div>
        {issueFor(issues, "workTypes") ? <p className="note note-error" role="alert">{issueFor(issues, "workTypes")!.charAt(0).toUpperCase() + issueFor(issues, "workTypes")!.slice(1)}</p> : null}
        {types.map((t) => (
          <div key={t.name} className="sub-card">
            <strong>{t.name}: next due</strong>
            <div className="grid">
              <Input label="At odometer" suffix={vehicle.distanceUnit} value={t.nextDueOdometer} onChange={(v) => updateType(t.name, { nextDueOdometer: v })} type="number" inputMode="numeric" min="0" />
              <Input label="Or on date" type="date" value={t.nextDueDate} onChange={(v) => updateType(t.name, { nextDueDate: v })} />
            </div>
          </div>
        ))}
      </section>

      <section className="form-section" aria-labelledby="readings-heading">
        <div className="section-head">
          <h3 id="readings-heading">Garage readings</h3>
          <p className="muted small">Measurements and checks from the report. Voltage readings are charted automatically.</p>
        </div>
        <div className="chips">
          {QUICK_KEYS.map((q) => (
            <button key={q.key} type="button" className="chip-toggle quick" onClick={() => addRow(q)}>
              + {q.label}
            </button>
          ))}
        </div>
        <div className="kv-list">
          {rows.map((r, index) => (
            <div key={r.id} className="kv-row">
              <div className="kv-main">
                <Input label="Reading" value={r.key} onChange={(v) => updateRow(r.id, { key: v })} list="keys" placeholder="tread front left" error={rowIssue(r, index, "key")} />
                <Input label="Value" value={r.value} onChange={(v) => updateRow(r.id, { value: v })} placeholder="5.2 or OK" error={rowIssue(r, index, "value")} />
                <Input label="Unit" value={r.unit} onChange={(v) => updateRow(r.id, { unit: v })} placeholder="mm" error={rowIssue(r, index, "unit")} />
                <button type="button" className="icon-button" aria-label={`Remove reading ${r.key || index + 1}`} onClick={() => removeRow(r.id)}>
                  ×
                </button>
              </div>
              {r.more ? (
                <div className="kv-more">
                  <Input label="Group" value={r.group} onChange={(v) => updateRow(r.id, { group: v })} placeholder="wheel alignment" error={rowIssue(r, index, "group")} />
                  <Segmented
                    label="Before or after"
                    value={r.phase}
                    onChange={(v) => updateRow(r.id, { phase: v })}
                    options={[
                      { value: "", label: "Neither" },
                      { value: "before", label: "Before" },
                      { value: "after", label: "After" },
                    ]}
                    error={rowIssue(r, index, "phase")}
                  />
                </div>
              ) : (
                <button type="button" className="link" onClick={() => updateRow(r.id, { more: true })}>
                  Group and before/after (for alignment readings)
                </button>
              )}
            </div>
          ))}
        </div>
        <button type="button" className="secondary" onClick={() => addRow()} style={{ justifySelf: "start" }}>
          + Add a reading
        </button>
      </section>

      <section className="form-section" aria-labelledby="notes-heading">
        <h3 id="notes-heading">Notes and documents</h3>
        <Textarea label="Notes" value={visit.notes} onChange={set("notes")} error={issueFor(issues, "notes")} placeholder="Coolant OK, topped up wiper fluid, rear brakes to check next visit…" hint="Saved exactly as you write them." />
        {editing ? null : (
          <>
        <label className="dropzone">
          <strong>Attach the garage's documents</strong>
          <span className="muted small">PDF or photos (JPEG, PNG, HEIC), up to 20 MB each. Click to choose files.</span>
          <input
            type="file"
            multiple
            accept=".pdf,.jpg,.jpeg,.png,.heic,.heif,application/pdf,image/jpeg,image/png,image/heic,image/heif"
            onChange={(e) => {
              addFiles(e.target.files);
              e.target.value = "";
            }}
          />
        </label>
        {files.length > 0 ? (
          <ul className="file-list">
            {files.map((f, i) => (
              <li key={`${f.name}-${i}`} className={`file-item${f.size > MAX_FILE_BYTES ? " failed" : ""}`}>
                <span className="name">{f.name}</span>
                <span className="muted small">{sizeLabel(f.size)}{f.size > MAX_FILE_BYTES ? " (too large)" : ""}</span>
                <button type="button" className="icon-button" style={{ minHeight: 30, minWidth: 30 }} aria-label={`Remove ${f.name}`} onClick={() => setFiles((c) => c.filter((_, j) => j !== i))}>
                  ×
                </button>
              </li>
            ))}
          </ul>
        ) : null}
          </>
        )}
      </section>

      <OtherIssues issues={issues.filter((i) => !otherShown(i.field))} shown={[]} />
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
            {editing ? (busy ? "Saving…" : "Save changes") : busy ? (files.length > 0 ? "Saving and attaching…" : "Saving…") : "Save service"}
          </button>
          {editing ? (
            <button type="button" className="secondary" onClick={onHistory} disabled={busy}>
              Cancel
            </button>
          ) : null}
        </div>
      )}
    </form>
  );
}
