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

// The Charges screen at #/charges: every charge of the selected vehicle, newest first, each with an Edit action.
import { useEffect, useRef, useState } from "react";
import { get } from "./api";
import { formatDateTime, formatKwh, formatMoney, formatWhole } from "./format";
import { BoltIcon } from "./icons";
import type { ChargingSession, Vehicle } from "./types";
import { Card } from "./ui";

const PAGE = 25;

function Row({ session, focused, onEdit }: { session: ChargingSession; focused: boolean; onEdit: () => void }) {
  const ref = useRef<HTMLTableRowElement>(null);
  useEffect(() => {
    if (focused) ref.current?.scrollIntoView({ block: "center" });
  }, [focused]);
  const s = session;
  return (
    <tr ref={ref} id={`charge-${s.id}`} className={focused ? "focused" : undefined}>
      <td>{formatDateTime(s.startedAt)}</td>
      <td>{s.sourceName ?? (s.category === "home" ? "Home" : "Public")}</td>
      <td>
        <span className={`pill pill-${s.chargingType.toLowerCase()}`}>
          {s.chargingType === "DC" ? <BoltIcon size={12} /> : null}
          {s.chargingType}
        </span>
      </td>
      <td className="num">{formatKwh(s.chargerEnergyWh)}</td>
      <td className="num" title={s.batteryEnergyBasis === "from_battery_level" ? "Worked out from the battery levels" : undefined}>
        {s.batteryEnergyBasis === "from_battery_level" ? "≈ " : ""}
        {formatKwh(s.batteryEnergyWh)}
      </td>
      <td className="num">{s.costMinor !== null && s.currency ? formatMoney(s.costMinor, s.currency) : "—"}</td>
      <td className="num">{formatWhole(s.odometer)}</td>
      <td>
        <button type="button" className="link small" onClick={onEdit} aria-label={`Edit the charge on ${formatDateTime(s.startedAt)}`}>
          Edit
        </button>
      </td>
    </tr>
  );
}

export function Charges({ vehicle, focusId, onNew, onEdit }: { vehicle: Vehicle; focusId?: string | undefined; onNew: () => void; onEdit: (id: string) => void }) {
  const [sessions, setSessions] = useState<ChargingSession[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [shown, setShown] = useState(PAGE);

  useEffect(() => {
    setSessions(null);
    setError(null);
    get<ChargingSession[]>(`/vehicles/${vehicle.id}/charging-sessions`)
      .then((list) => {
        const newestFirst = [...list].sort((a, b) => b.startedAt.localeCompare(a.startedAt));
        setSessions(newestFirst);
        // Coming back from an edit, make sure the edited charge is on the screen even if it is further down the list.
        const at = focusId ? newestFirst.findIndex((s) => s.id === focusId) : -1;
        if (at >= PAGE) setShown(Math.ceil((at + 1) / PAGE) * PAGE);
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : "Could not load the charges."));
  }, [vehicle.id, focusId]);

  return (
    <div className="stack">
      <Card title="Charges" aside={<button type="button" onClick={onNew}>Log a charge</button>}>
        {error ? (
          <div className="banner banner-error" role="alert">{error}</div>
        ) : sessions === null ? (
          <p className="muted" role="status">Loading…</p>
        ) : sessions.length === 0 ? (
          <p className="muted">No charges yet. Log one to start tracking your energy use and costs.</p>
        ) : (
          <>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>When</th>
                    <th>Where</th>
                    <th>Type</th>
                    <th className="num">Supplied</th>
                    <th className="num">Battery</th>
                    <th className="num">Cost</th>
                    <th className="num">Odometer</th>
                    <th><span className="visually-hidden">Actions</span></th>
                  </tr>
                </thead>
                <tbody>
                  {sessions.slice(0, shown).map((s) => (
                    <Row key={s.id} session={s} focused={s.id === focusId} onEdit={() => onEdit(s.id)} />
                  ))}
                </tbody>
              </table>
            </div>
            <p className="muted small">
              Showing {Math.min(shown, sessions.length)} of {sessions.length} charge{sessions.length === 1 ? "" : "s"}, newest first.
            </p>
            {shown < sessions.length ? (
              <div className="actions">
                <button type="button" className="secondary" onClick={() => setShown((n) => n + PAGE)}>
                  Show more
                </button>
              </div>
            ) : null}
          </>
        )}
      </Card>
    </div>
  );
}
