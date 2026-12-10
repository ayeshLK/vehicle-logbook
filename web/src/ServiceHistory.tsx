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

import { useEffect, useRef, useState } from "react";
import { get } from "./api";
import { formatDate, formatDistance, formatMoney } from "./format";
import type { ServiceRecord, Vehicle } from "./types";
import { Card } from "./ui";

function Record({ record, unit, focused, onEdit }: { record: ServiceRecord; unit: Vehicle["distanceUnit"]; focused: boolean; onEdit: () => void }) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    if (focused) ref.current?.scrollIntoView({ block: "center" });
  }, [focused]);
  const due = record.workTypes.filter((w) => w.nextDueOdometer !== null || w.nextDueDate !== null);
  const hasDetail = record.keyValues.length > 0 || record.notes || record.attachments.length > 0 || due.length > 0 || record.serviceAdvisor || record.technician;
  return (
    <article ref={ref} id={`record-${record.id}`} className={`history-item${focused ? " focused" : ""}`}>
      <div className="history-top">
        <span className="history-date">{formatDate(record.date)}</span>
        <span className="strong">{record.provider}</span>
        {record.workTypes.map((w) => (
          <span key={w.id} className="tag">{w.name}</span>
        ))}
        <button type="button" className="link small" style={{ marginLeft: "auto" }} onClick={onEdit} aria-label={`Edit the visit on ${formatDate(record.date)} at ${record.provider}`}>
          Edit
        </button>
      </div>
      <div className="history-meta">
        <span>Odometer <span className="strong">{formatDistance(record.odometer, unit)}</span></span>
        {record.jobNumber ? <span>Job <span className="strong">{record.jobNumber}</span></span> : null}
        {record.costMinor !== null && record.currency ? (
          <span>{record.costMinor === 0 ? <span className="strong">Free</span> : <span className="strong">{formatMoney(record.costMinor, record.currency)}</span>}</span>
        ) : null}
        {record.attachments.length > 0 ? <span>{record.attachments.length} document{record.attachments.length === 1 ? "" : "s"}</span> : null}
      </div>
      {hasDetail ? (
        <details className="more" open={focused || undefined}>
          <summary>Details</summary>
          <div>
            {record.serviceAdvisor || record.technician ? (
              <p className="muted small">
                {record.serviceAdvisor ? `Advisor: ${record.serviceAdvisor}` : ""}
                {record.serviceAdvisor && record.technician ? " · " : ""}
                {record.technician ? `Technician: ${record.technician}` : ""}
                {record.socPercent !== null ? ` · Battery ${record.socPercent}% at the visit` : ""}
              </p>
            ) : null}
            {due.length > 0 ? (
              <div>
                <span className="eyebrow">Next due</span>
                <ul>
                  {due.map((w) => (
                    <li key={w.id}>
                      <span style={{ textTransform: "capitalize" }}>{w.name}</span>:{" "}
                      {[w.nextDueOdometer !== null ? `at ${formatDistance(w.nextDueOdometer, unit)}` : null, w.nextDueDate ? `by ${formatDate(w.nextDueDate)}` : null].filter(Boolean).join(" or ")}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {record.keyValues.length > 0 ? (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Reading</th>
                      <th className="num">Value</th>
                      <th>Unit</th>
                      <th>Note</th>
                    </tr>
                  </thead>
                  <tbody>
                    {record.keyValues.map((kv) => (
                      <tr key={kv.id}>
                        <td>{kv.key}</td>
                        <td className="num">{kv.valueText}</td>
                        <td className="muted">{kv.unit ?? ""}</td>
                        <td className="muted">{[kv.groupLabel, kv.phase].filter(Boolean).join(" · ")}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
            {record.notes ? <p style={{ whiteSpace: "pre-wrap" }}>{record.notes}</p> : null}
            {record.attachments.length > 0 ? (
              <div>
                <span className="eyebrow">Documents</span>
                <ul>
                  {record.attachments.map((a) => (
                    <li key={a.id}>
                      <a className="attachment-link" href={`/api/attachments/${a.id}`} target="_blank" rel="noopener noreferrer">
                        {a.originalName}
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        </details>
      ) : null}
    </article>
  );
}

export function ServiceHistory({ vehicle, onNew, onEdit, focusId }: { vehicle: Vehicle; onNew: () => void; onEdit: (id: string) => void; focusId?: string | undefined }) {
  const [records, setRecords] = useState<ServiceRecord[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setRecords(null);
    setError(null);
    get<ServiceRecord[]>(`/vehicles/${vehicle.id}/service-records`)
      .then(setRecords)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : "Could not load the service history."));
  }, [vehicle.id]);

  return (
    <div className="stack">
      <Card title="Service history" aside={<button type="button" onClick={onNew}>Record a service</button>}>
        {error ? (
          <div className="banner banner-error" role="alert">{error}</div>
        ) : records === null ? (
          <p className="muted" role="status">Loading…</p>
        ) : records.length === 0 ? (
          <p className="muted">No services recorded yet. Record one to start tracking what's due and your garage's readings.</p>
        ) : (
          <div className="history">
            {records.map((r) => (
              <Record key={r.id} record={r} unit={vehicle.distanceUnit} focused={r.id === focusId} onEdit={() => onEdit(r.id)} />
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
