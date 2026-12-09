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

import { useEffect, useState } from "react";
import { get } from "./api";
import { daysAgo, formatDate, formatWhole } from "./format";
import { BatteryGauge } from "./icons";
import type { DashboardCard } from "./types";
import { StatusChip } from "./ui";

function VehicleCard({ card, onOpen }: { card: DashboardCard; onOpen: (id: string) => void }) {
  const { vehicle, latestReading, latestSoc, nextDue, dueBadge, lastCharge } = card;
  const inactive = vehicle.status !== "active";
  return (
    <a
      className={`vehicle-card${inactive ? " inactive" : ""}`}
      href="#/home"
      onClick={() => onOpen(vehicle.id)}
      aria-label={`Open ${vehicle.name}`}
    >
      <div className="vc-head">
        <div>
          <h2>{vehicle.name}</h2>
          <p className="muted small">
            {vehicle.year} {vehicle.make} {vehicle.model}
          </p>
        </div>
        {inactive ? <span className="tag">{vehicle.status}</span> : dueBadge > 0 ? <span className="badge" aria-label={`${dueBadge} items need attention`}>{dueBadge}</span> : null}
      </div>

      <div className="vc-stats">
        <div>
          <span className="eyebrow">Odometer</span>
          {latestReading ? (
            <span className="vc-big">
              {formatWhole(latestReading.value)}
              <small>{vehicle.distanceUnit}</small>
            </span>
          ) : (
            <span className="muted small">No reading yet</span>
          )}
          {latestReading ? <span className="muted small">{daysAgo(latestReading.recordedAt)}</span> : null}
        </div>
        <div>
          <span className="eyebrow">Battery</span>
          {latestSoc ? (
            <>
              <span className="vc-big">
                {latestSoc.percent}
                <small>%</small>
              </span>
              <BatteryGauge percent={latestSoc.percent} />
            </>
          ) : (
            <span className="muted small">Not recorded</span>
          )}
        </div>
      </div>

      <div className="vc-foot">
        {nextDue ? (
          <span className="vc-due">
            <StatusChip status={nextDue.status} />
            <span className="small">{nextDue.workTypeName}</span>
          </span>
        ) : (
          <span className="muted small">Nothing due</span>
        )}
        {lastCharge ? <span className="muted small">Last charge {formatDate(lastCharge.startedAt)}</span> : null}
      </div>
    </a>
  );
}

export function Dashboard({ onOpen, onAdd }: { onOpen: (id: string) => void; onAdd: () => void }) {
  const [cards, setCards] = useState<DashboardCard[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    get<DashboardCard[]>("/dashboard")
      .then(setCards)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : "Could not load your vehicles."));
  }, []);

  if (error) return <div className="banner banner-error" role="alert">{error}</div>;
  if (cards === null) return <p className="muted" role="status">Loading…</p>;

  const active = cards.filter((c) => c.vehicle.status === "active");
  const archived = cards.filter((c) => c.vehicle.status !== "active");
  const attention = active.reduce((sum, c) => sum + c.dueBadge, 0);

  return (
    <div className="stack">
      <div className="dash-head">
        <div>
          <h1>Your vehicles</h1>
          <p className="muted">
            {attention > 0 ? `${attention} item${attention === 1 ? " needs" : "s need"} attention.` : "Nothing needs attention right now."}
          </p>
        </div>
      </div>
      <div className="vehicle-grid">
        {active.map((c) => (
          <VehicleCard key={c.vehicle.id} card={c} onOpen={onOpen} />
        ))}
        <button type="button" className="vehicle-card add-card" onClick={onAdd}>
          <span className="add-plus" aria-hidden="true">+</span>
          <strong>Add a vehicle</strong>
        </button>
      </div>
      {archived.length > 0 ? (
        <>
          <h2 className="section-title">Sold or retired</h2>
          <div className="vehicle-grid">
            {archived.map((c) => (
              <VehicleCard key={c.vehicle.id} card={c} onOpen={onOpen} />
            ))}
          </div>
        </>
      ) : null}
    </div>
  );
}
