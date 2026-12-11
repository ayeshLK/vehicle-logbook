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
import { daysAgo, formatDate, formatDateTime, formatDistance, formatKwh, formatMoney, formatNumber, formatWhole } from "./format";
import { BatteryGauge, BatteryIcon, BoltIcon, GaugeIcon, PlugIcon, ShareRing, WrenchIcon } from "./icons";
import type { DistanceUnit, DueItem, Home as HomeData, Vehicle } from "./types";
import { HomeSkeleton, StatusChip } from "./ui";

/** The one figure that says where an item stands: distance if there is a due odometer, else days. */
function headline(item: DueItem, unit: DistanceUnit): { value: string; caption: string } | null {
  if (item.distanceRemaining !== null) {
    return {
      value: `${formatWhole(Math.abs(item.distanceRemaining))} ${unit}`,
      caption: item.distanceRemaining >= 0 ? "to go" : "past due",
    };
  }
  if (item.daysRemaining !== null) {
    const days = Math.abs(item.daysRemaining);
    return { value: `${days} day${days === 1 ? "" : "s"}`, caption: item.daysRemaining >= 0 ? "to go" : "past due" };
  }
  return null;
}

function dueLines(item: DueItem, unit: DistanceUnit): string[] {
  const lines: string[] = [];
  if (item.nextDueOdometer !== null) lines.push(`Due at ${formatDistance(item.nextDueOdometer, unit)}`);
  if (item.nextDueDate !== null) {
    lines.push(`${item.nextDueOdometer !== null ? "or by" : "Due"} ${formatDate(item.nextDueDate)}`);
  }
  return lines;
}

function DueRow({ item, unit }: { item: DueItem; unit: DistanceUnit }) {
  const decided = item.decidedBy === "distance" ? "by distance" : item.decidedBy === "date" ? "by date" : null;
  const figure = headline(item, unit);
  return (
    <li className="due-item" data-status={item.status}>
      <div className="due-main">
        <div className="due-head">
          <strong className="due-name">{item.workTypeName}</strong>
          <StatusChip status={item.status} />
          {decided && item.status !== "upcoming" ? <span className="muted small">decided {decided}</span> : null}
        </div>
        <p className="due-line muted">{dueLines(item, unit).join(" · ")}</p>
        {item.estimate?.kind === "estimated" ? (
          <p className="due-line muted">
            At about {formatWhole(item.estimate.averagePerDay)} {unit} a day, roughly {item.estimate.daysToDue} {item.estimate.daysToDue === 1 ? "day" : "days"} (around {formatDate(item.estimate.estimatedDate)}). An estimate.
          </p>
        ) : item.estimate?.kind === "insufficient" ? (
          <p className="due-line muted small">
            {item.estimate.reason === "not_enough_readings" ? "A few more odometer readings will let me estimate when this falls due." : "No recent driving to estimate from."}
          </p>
        ) : null}
        {item.distanceMayBeOutOfDate ? <p className="due-line warn small">The latest odometer reading is old, so the distance here may be out of date.</p> : null}
      </div>
      {figure ? (
        <div className="headline">
          <span className="headline-value">{figure.value}</span>
          <span className="headline-caption">{figure.caption}</span>
        </div>
      ) : null}
    </li>
  );
}

export function Home({ vehicle, onNavigate }: { vehicle: Vehicle; onNavigate: (route: string) => void }) {
  const [data, setData] = useState<HomeData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setData(null);
    setError(null);
    get<HomeData>(`/vehicles/${vehicle.id}/home`)
      .then(setData)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : "Could not load this vehicle."));
  }, [vehicle.id]);

  if (error) return <div className="banner banner-error" role="alert">{error}</div>;
  if (!data) return <HomeSkeleton />;

  const unit = data.vehicle.distanceUnit;
  const { due, latestReading, latestSoc, recentSessions, snapshot } = data;
  const efficiency = snapshot.latestEfficiency;
  const capacity = snapshot.latestCapacityEstimate;

  return (
    <div className="bento">
      <section className="tile tile-vehicle">
        <div className="vehicle-title">
          <h1>{data.vehicle.name}</h1>
          <p className="muted">
            {data.vehicle.year} {data.vehicle.make} {data.vehicle.model}
            {data.vehicle.ratedCapacityWh ? ` · ${formatKwh(data.vehicle.ratedCapacityWh)} battery` : ""}
          </p>
        </div>
        <div className="odometer-block">
          {latestReading ? (
            <>
              <span className="eyebrow">Odometer</span>
              <span className="odo-value">
                {formatWhole(latestReading.value)}
                <small>{unit}</small>
              </span>
              <span className="muted small">
                {formatDate(latestReading.recordedAt)} · {daysAgo(latestReading.recordedAt)}
              </span>
            </>
          ) : (
            <span className="muted">No odometer reading yet</span>
          )}
        </div>
        <div className="actions">
          <button type="button" onClick={() => onNavigate("weekly-check")}>Weekly check</button>
          <button type="button" className="secondary" onClick={() => onNavigate("charge")}>Log a charge</button>
          <button type="button" className="secondary" onClick={() => onNavigate("service-new")}>Record a service</button>
          <button type="button" className="link" onClick={() => onNavigate("vehicle-edit")}>Vehicle details</button>
        </div>
      </section>

      <section className="tile tile-battery">
        <header>
          <span className="card-icon"><BatteryIcon /></span>
          <h2>Battery</h2>
        </header>
        {latestSoc ? (
          <div className="battery-big">
            <span className="battery-percent">
              {latestSoc.percent}
              <small>%</small>
            </span>
            <BatteryGauge percent={latestSoc.percent} />
            <span className="muted small">As of {formatDate(latestSoc.recordedAt)} · {daysAgo(latestSoc.recordedAt)}</span>
          </div>
        ) : (
          <p className="muted small">Add your battery level in the weekly check and it shows here.</p>
        )}
      </section>

      <section className="tile tile-due">
        <header>
          <span className="card-icon"><WrenchIcon /></span>
          <h2>What's due</h2>
          {due.badge > 0 ? (
            <span className="aside">
              <span className="badge" aria-label={`${due.badge} items need attention`}>{due.badge}</span>
            </span>
          ) : null}
        </header>
        {due.items.length === 0 ? (
          <p className="muted">Nothing is tracked yet. When you record a service, add the garage's next-due odometer or date and it will appear here.</p>
        ) : (
          <ul className="due-list">
            {due.items.map((item) => (
              <DueRow key={item.workTypeId} item={item} unit={unit} />
            ))}
          </ul>
        )}
      </section>

      <section className="tile tile-efficiency">
        <header>
          <span className="card-icon"><GaugeIcon /></span>
          <h2>Efficiency</h2>
        </header>
        {efficiency ? (
          <>
            <span className="metric">
              {formatNumber(efficiency.batteryPer100)}
              <small>kWh/100 {unit}</small>
            </span>
            <span className="muted small">Battery-side, over {formatDistance(efficiency.distance, unit)} to {formatDate(efficiency.endAt)}.</span>
            <div className="pair">
              <div>
                <span className="eyebrow">From the charger</span>
                <span className="metric-sm">
                  {efficiency.chargerPer100 !== null ? formatNumber(efficiency.chargerPer100) : "—"}
                  {efficiency.chargerPer100 !== null ? <small className="muted small"> kWh/100 {unit}</small> : null}
                </span>
              </div>
              <div>
                <span className="eyebrow">Figure is</span>
                <span className="metric-sm">{efficiency.correction === "corrected" ? "Corrected" : "Uncorrected"}</span>
              </div>
            </div>
            {efficiency.correction === "uncorrected" ? (
              <span className="note warn">
                {efficiency.uncorrectedReason === "soc_missing" ? "A battery level is missing at one end." : "No battery capacity is known."}
              </span>
            ) : null}
          </>
        ) : (
          <p className="muted small">Not enough data yet. Log charges with the battery level, and record the battery level in your weekly check.</p>
        )}
      </section>

      <section className="tile tile-health">
        <header>
          <span className="card-icon"><BatteryIcon /></span>
          <h2>Battery health (estimates)</h2>
        </header>
        {capacity ? (
          <>
            <div className="metric-row">
              {capacity.shareOfRatedPercent !== null ? (
                <ShareRing percent={capacity.shareOfRatedPercent} label={`${formatNumber(capacity.shareOfRatedPercent)}% of rated capacity`} />
              ) : null}
              <div>
                <span className="metric">{formatKwh(capacity.capacityWh)}</span>
                <p className="muted small">{capacity.shareOfRatedPercent !== null ? `${formatNumber(capacity.shareOfRatedPercent)}% of rated capacity` : "Apparent capacity"}</p>
              </div>
            </div>
            <div className="pair">
              <div>
                <span className="eyebrow">Charging efficiency</span>
                <span className="metric-sm">{snapshot.medianChargingEfficiency !== null ? `${formatNumber(snapshot.medianChargingEfficiency * 100)}%` : "—"}</span>
              </div>
              <div>
                <span className="eyebrow">From the charge on</span>
                <span className="metric-sm">{formatDate(capacity.observedAt)}</span>
              </div>
            </div>
            <span className="muted small">Estimated from the car's displayed battery level. This is not a health reading.</span>
          </>
        ) : snapshot.latestChargerEnergyPerPoint ? (
          <>
            <div style={{ display: "grid", gap: "0.2rem" }}>
              <span className="eyebrow">Charger energy per 1% of battery</span>
              <span className="metric">{snapshot.latestChargerEnergyPerPoint.kwhPerPoint.toFixed(3)} <small className="muted">kWh/%</small></span>
              <p className="muted small">
                Latest {snapshot.latestChargerEnergyPerPoint.chargingType} charge, {snapshot.latestChargerEnergyPerPoint.startSocPercent}% to {snapshot.latestChargerEnergyPerPoint.endSocPercent}% ({formatDate(snapshot.latestChargerEnergyPerPoint.observedAt)}).
              </p>
            </div>
            <span className="muted small">
              The car shows no energy, so the capacity cannot be estimated. If this figure creeps up over months, the battery is taking more for the same percentage. See Trends.
            </span>
          </>
        ) : (
          <p className="muted small">Needs a charge that raised the battery level by at least 30 points, with the level before and after. Then this shows how much the charger delivers per 1% of battery.</p>
        )}
      </section>

      <section className="tile tile-charges">
        <header>
          <span className="card-icon"><PlugIcon /></span>
          <h2>Recent charges</h2>
          <button type="button" className="link small" style={{ marginLeft: "auto" }} onClick={() => onNavigate("charges")}>
            See all charges
          </button>
        </header>
        {recentSessions.length === 0 ? (
          <p className="muted">No charges yet.</p>
        ) : (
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
                </tr>
              </thead>
              <tbody>
                {recentSessions.map((s) => (
                  <tr key={s.id}>
                    <td>{formatDateTime(s.startedAt)}</td>
                    <td>{s.sourceName ?? (s.category === "home" ? "Home" : "Public")}</td>
                    <td>
                      <span className={`pill pill-${s.chargingType.toLowerCase()}`}>
                        {s.chargingType === "DC" ? <BoltIcon size={12} /> : null}
                        {s.chargingType}
                      </span>
                    </td>
                    <td className="num">{formatKwh(s.chargerEnergyWh)}</td>
                    <td className="num" title={s.batteryEnergyBasis === "from_battery_level" ? "Worked out from the battery levels" : undefined}>{s.batteryEnergyBasis === "from_battery_level" ? "≈ " : ""}{formatKwh(s.batteryEnergyWh)}</td>
                    <td className="num">{s.costMinor !== null && s.currency ? formatMoney(s.costMinor, s.currency) : "—"}</td>
                    <td className="num">{formatWhole(s.odometer)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
