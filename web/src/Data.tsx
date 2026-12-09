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

import { useCallback, useEffect, useState } from "react";
import { get } from "./api";
import { formatDateTime } from "./format";
import type { Vehicle } from "./types";
import { Card } from "./ui";

interface ImportProblem {
  table: string;
  id: string;
  kind: string;
  reason: string;
}
interface Skipped {
  table: string;
  id: string;
  direct: boolean;
  reason: string;
  dependentCount?: number;
  causedBy?: { table: string; id: string };
}
interface Report {
  schemaVersion: string;
  records: number;
  clean: boolean;
  problems: ImportProblem[];
  skipped: Skipped[];
  clearedLinks: Array<{ table: string; id: string; column: string; attachmentId: string; reason: string }>;
}
interface Outcome {
  stored: boolean;
  mode: "reject" | "skip";
  report: Report;
  notStoredBecause?: string;
  imported?: { records: number; attachments: number };
}
interface Backup {
  name: string;
  createdAt: string | null;
  valid: boolean;
  attachmentFiles: number | null;
  problems: string[];
}
interface BackupList {
  backups: Backup[];
  status: { lastRunAt: string | null; lastOk: boolean | null; lastError: string | null; lastBackup: string | null };
  folder: string | null;
  pendingRestore: { backupDir: string; requestedAt: string } | null;
  lastRestoreFailure: { at: string; error: string } | null;
}
interface IntegrityProblem {
  kind: string;
  severity: "error" | "info";
  message: string;
}
interface Integrity {
  checkedAt: string;
  ok: boolean;
  problems: IntegrityProblem[];
  checked: { attachmentFiles: number; records: number };
}

async function post<T>(path: string, body?: BodyInit | null, headers?: Record<string, string>): Promise<{ ok: true; data: T } | { ok: false; message: string }> {
  try {
    const response = await fetch(`/api${path}`, { method: "POST", ...(body ? { body, ...(headers ? { headers } : {}) } : {}) });
    const data = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    if (response.ok) return { ok: true, data: data as T };
    const issues = data?.["issues"] as Array<{ message: string }> | undefined;
    return { ok: false, message: issues?.[0]?.message ?? (data?.["message"] as string | undefined) ?? `The server answered ${response.status}.` };
  } catch {
    return { ok: false, message: "Could not reach the server. Is it running?" };
  }
}

const json = (value: unknown) => JSON.stringify(value);
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function saveReport(report: unknown, name: string) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

function ImportSection() {
  const [file, setFile] = useState<File | null>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function check(chosen: File) {
    setFile(chosen);
    setReport(null);
    setOutcome(null);
    setError(null);
    setBusy(true);
    const result = await post<Report>("/import?dryRun=true", chosen, { "content-type": "application/zip" });
    setBusy(false);
    if (result.ok) setReport(result.data);
    else setError(result.message);
  }

  async function run(mode: "reject" | "skip") {
    if (!file) return;
    setBusy(true);
    const result = await post<Outcome>(`/import?mode=${mode}`, file, { "content-type": "application/zip" });
    setBusy(false);
    if (result.ok) setOutcome(result.data);
    else setError(result.message);
  }

  const direct = report?.skipped.filter((s) => s.direct) ?? [];
  const dependents = (report?.skipped.length ?? 0) - direct.length;

  return (
    <Card title="Import">
      <p className="muted">
        Load a full export into an empty logbook (a new data folder). The whole file is checked first and nothing is stored until you choose. An import never merges into or overwrites existing vehicles.
      </p>
      <label className="dropzone">
        <strong>{file ? file.name : "Choose an export (.zip)"}</strong>
        <span className="muted small">The file is checked straight away; nothing is imported yet.</span>
        <input type="file" accept=".zip,application/zip" onChange={(e) => e.target.files?.[0] && void check(e.target.files[0])} />
      </label>
      {busy ? <p className="muted" role="status">Working…</p> : null}
      {error ? <div className="banner banner-error" role="alert">{error}</div> : null}

      {outcome ? (
        outcome.stored ? (
          <div className="banner banner-success" role="status">
            Imported {outcome.imported?.records} records and {outcome.imported?.attachments} document{outcome.imported?.attachments === 1 ? "" : "s"}.
            {outcome.report.skipped.length > 0 ? ` ${outcome.report.skipped.length} record${outcome.report.skipped.length === 1 ? " was" : "s were"} skipped.` : ""}
            <div className="actions">
              {outcome.report.skipped.length > 0 || outcome.report.clearedLinks.length > 0 ? (
                <button type="button" className="secondary" onClick={() => saveReport(outcome.report, "import-report.json")}>Save the report of skipped records</button>
              ) : null}
              <button type="button" onClick={() => { window.location.hash = "#/"; window.location.reload(); }}>Open the logbook</button>
            </div>
          </div>
        ) : (
          <div className="banner banner-error" role="alert">{outcome.notStoredBecause}</div>
        )
      ) : report ? (
        report.clean ? (
          <div className="banner banner-success" role="status">
            The file is clean: {report.records} records, nothing wrong found.
            <div className="actions">
              <button type="button" disabled={busy} onClick={() => void run("reject")}>Import</button>
            </div>
          </div>
        ) : (
          <>
            <div className="banner banner-warning" role="alert">
              <strong>{report.problems.length} record{report.problems.length === 1 ? "" : "s"} failed the checks.</strong> By default nothing is imported.
            </div>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr><th>Kind of record</th><th>Id</th><th>Problem</th></tr>
                </thead>
                <tbody>
                  {report.problems.map((p) => (
                    <tr key={`${p.table}:${p.id}`}>
                      <td>{p.table.replace(/_/g, " ")}</td>
                      <td className="muted small">{p.id}</td>
                      <td>{capital(p.reason.replace(/_/g, " "))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="small">
              If you skip the invalid records, {report.records - report.skipped.length} of {report.records} records are imported. {direct.length} failed themselves
              {dependents > 0 ? ` and ${dependents} more are left out because they depend on them (for example a charge's odometer reading, or a vehicle's records)` : ""}
              {report.clearedLinks.length > 0 ? `; ${report.clearedLinks.length} link${report.clearedLinks.length === 1 ? "" : "s"} to a skipped document would be cleared` : ""}.
            </p>
            <div className="actions">
              <button type="button" disabled={busy} onClick={() => { setReport(null); setFile(null); }}>Import nothing</button>
              <button type="button" className="secondary" disabled={busy} onClick={() => void run("skip")}>Skip the invalid records and import the rest</button>
              <button type="button" className="secondary" onClick={() => saveReport(report, "import-check-report.json")}>Save the report</button>
            </div>
          </>
        )
      ) : null}
    </Card>
  );
}

function BackupSection() {
  const [data, setData] = useState<BackupList | null>(null);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [restoring, setRestoring] = useState<string | null>(null);
  const [typed, setTyped] = useState("");

  const load = useCallback(() => get<BackupList>("/backups").then(setData).catch(() => undefined), []);
  useEffect(() => { void load(); }, [load]);

  async function backUp() {
    setBusy(true);
    const result = await post<{ valid: boolean; problems: string[]; name: string }>("/backups");
    setBusy(false);
    if (!result.ok) setMessage({ kind: "error", text: result.message });
    else if (!result.data.valid) setMessage({ kind: "error", text: `The backup was made but failed verification, so it does not count: ${result.data.problems.join(" ")}` });
    else setMessage({ kind: "ok", text: "Backup made and verified: it was restored to a temporary place and read back successfully." });
    await load();
  }

  async function restore(name: string) {
    const result = await post<{ name: string }>(`/backups/${encodeURIComponent(name)}/restore`, json({ confirm: true }), { "content-type": "application/json" });
    setMessage(result.ok ? { kind: "ok", text: "Restore scheduled. Stop the app and start it again to carry it out; a copy of the current data is saved first." } : { kind: "error", text: result.message });
    setRestoring(null);
    setTyped("");
    await load();
  }

  return (
    <Card title="Backups" aside={<button type="button" disabled={busy || data?.folder === null} onClick={() => void backUp()}>Back up now</button>}>
      <p className="muted">
        A backup holds the database and every document. Each one is checked by restoring it to a temporary place. They are kept in <code>{data?.folder ?? "…"}</code>; copy that folder somewhere off this computer now and then, because a backup on the same disk does not survive the disk.
      </p>
      {data?.status.lastRunAt ? (
        <p className={data.status.lastOk ? "muted small" : "note note-error"}>
          Last automatic backup: {formatDateTime(data.status.lastRunAt)}, {data.status.lastOk ? "verified" : `FAILED. ${data.status.lastError ?? ""}`}
        </p>
      ) : (
        <p className="muted small">No automatic backup has run yet. They run every 24 hours while the app is open.</p>
      )}
      {data?.pendingRestore ? <div className="banner banner-warning">A restore is waiting. Stop the app and start it again to carry it out.</div> : null}
      {data?.lastRestoreFailure ? <div className="banner banner-error">The last requested restore could not be carried out ({formatDateTime(data.lastRestoreFailure.at)}); your data was left as it was. {data.lastRestoreFailure.error}</div> : null}
      {message ? <div className={`banner ${message.kind === "ok" ? "banner-success" : "banner-error"}`} role="status">{message.text}</div> : null}
      {data && data.backups.length === 0 ? <p className="muted">No backups yet.</p> : null}
      <ul className="file-list">
        {data?.backups.map((b) => (
          <li key={b.name} className={`file-item${b.valid ? "" : " failed"}`}>
            <span className="name">{b.createdAt ? formatDateTime(b.createdAt) : b.name} · {b.valid ? "verified" : "FAILED verification"}</span>
            <span className="muted small">{b.attachmentFiles ?? 0} document{b.attachmentFiles === 1 ? "" : "s"}</span>
            {b.valid ? (
              restoring === b.name ? (
                <span className="inline-add">
                  <input aria-label="Type RESTORE to confirm" placeholder="Type RESTORE" value={typed} onChange={(e) => setTyped(e.target.value)} />
                  <button type="button" disabled={typed !== "RESTORE"} onClick={() => void restore(b.name)}>Confirm</button>
                  <button type="button" className="secondary" onClick={() => { setRestoring(null); setTyped(""); }}>Cancel</button>
                </span>
              ) : (
                <button type="button" className="secondary" onClick={() => setRestoring(b.name)}>Restore…</button>
              )
            ) : null}
          </li>
        ))}
      </ul>
      {restoring ? <p className="note">Restoring replaces <strong>all</strong> current data with this backup. A safety copy of the current data is saved first, and the restore happens the next time the app starts.</p> : null}
    </Card>
  );
}

function IntegritySection() {
  const [report, setReport] = useState<Integrity | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Card title="Integrity check" aside={<button type="button" className="secondary" disabled={busy} onClick={() => { setBusy(true); get<Integrity>("/integrity").then(setReport).finally(() => setBusy(false)); }}>{busy ? "Checking…" : "Run the check"}</button>}>
      <p className="muted">Checks the database, every document against its stored checksum, and the links between records. It only reports; it never changes anything by itself.</p>
      {report ? (
        <>
          <div className={`banner ${report.ok ? "banner-success" : "banner-error"}`} role="status">
            {report.ok ? "No problems found." : `${report.problems.filter((p) => p.severity === "error").length} problem(s) found.`} Checked {report.checked.records} records and {report.checked.attachmentFiles} document{report.checked.attachmentFiles === 1 ? "" : "s"} on {formatDateTime(report.checkedAt)}.
          </div>
          <ul className="file-list">
            {report.problems.map((p, i) => (
              <li key={i} className={`file-item${p.severity === "error" ? " failed" : ""}`}>
                <span className="name" style={{ whiteSpace: "normal" }}>{p.message}</span>
                <span className="tag">{p.severity === "error" ? "problem" : "note"}</span>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </Card>
  );
}

function DeleteSection() {
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [chosen, setChosen] = useState("");
  const [typed, setTyped] = useState("");
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  useEffect(() => { get<Vehicle[]>("/vehicles").then(setVehicles).catch(() => undefined); }, []);
  const vehicle = vehicles.find((v) => v.id === chosen);

  async function remove() {
    if (!vehicle) return;
    const result = await post<{ vehicle: string; attachmentFiles: number }>(`/vehicles/${vehicle.id}/delete-permanently`, json({ confirmName: typed }), { "content-type": "application/json" });
    if (result.ok) {
      setMessage({ kind: "ok", text: `${result.data.vehicle} and all its records were permanently deleted.` });
      localStorage.removeItem("vehicleId");
      setTimeout(() => { window.location.hash = "#/"; window.location.reload(); }, 1500);
    } else setMessage({ kind: "error", text: result.message });
  }

  if (vehicles.length === 0) return null;
  return (
    <Card title="Delete a vehicle permanently">
      <p className="muted">Removes a vehicle with every record and document that belongs to it. It cannot be undone. To keep only the history, mark it sold or retired instead.</p>
      <label className="field">
        <span className="label">Vehicle</span>
        <select value={chosen} onChange={(e) => { setChosen(e.target.value); setTyped(""); setMessage(null); }}>
          <option value="">Choose…</option>
          {vehicles.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
        </select>
      </label>
      {vehicle ? (
        <>
          <p className="small">First, <a href="/api/export" download>download a full export</a> so you keep a copy. Then type <strong>{vehicle.name}</strong> to confirm.</p>
          <div className="inline-add">
            <input aria-label="Type the vehicle's name to confirm" placeholder={vehicle.name} value={typed} onChange={(e) => setTyped(e.target.value)} />
            <button type="button" disabled={typed !== vehicle.name} onClick={() => void remove()}>Delete permanently</button>
          </div>
        </>
      ) : null}
      {message ? <div className={`banner ${message.kind === "ok" ? "banner-success" : "banner-error"}`} role="status">{message.text}</div> : null}
    </Card>
  );
}

export function Data() {
  return (
    <div className="stack">
      <Card title="Your data">
        <p className="muted">Your records belong to you. Take a complete copy in a plain, documented format that does not depend on this app's database, or a set of spreadsheets.</p>
        <div className="actions">
          <a className="button-link" href="/api/export" download>Download a full export (.zip)</a>
          <a className="button-link secondary" href="/api/export/csv" download>Download spreadsheets (.csv in a .zip)</a>
        </div>
        <p className="muted small">The full export holds every record with its history, the settings, the agent's change list and every document, and can be imported again. The spreadsheets are for looking at your data and cannot be imported. The agent's access token is never included.</p>
      </Card>
      <ImportSection />
      <BackupSection />
      <IntegritySection />
      <DeleteSection />
    </div>
  );
}
