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

import { useEffect, useMemo, useState } from "react";
import { get } from "./api";
import { formatDate, formatDistance, formatKwh, formatMoney, formatNumber } from "./format";
import type { EfficiencyWindow, Vehicle } from "./types";
import { Card, Segmented } from "./ui";

interface CapacityPoint { observedAt: string; capacityWh: number; shareOfRatedPercent: number | null; startSocPercent: number; endSocPercent: number; chargingType: "AC" | "DC" }
interface ChargingEfficiencyPoint { observedAt: string; chargingType: "AC" | "DC"; efficiencyPercent: number }
interface PerPointPoint { observedAt: string; chargingType: "AC" | "DC"; kwhPerPoint: number; startSocPercent: number; endSocPercent: number }
interface PowerPoint { observedAt: string; chargingType: "AC" | "DC"; averageKw: number; peakKw: number | null; startSocPercent: number | null; endSocPercent: number | null }
interface SpreadPoint { observedAt: string; odometer: number; spreadVolts: number; socPercent: number | null; notComparableWithPrevious: boolean }
interface Money { currency: string; totalMinor: number }
interface MonthlyRow {
  month: string;
  distance: number | null;
  chargedBatteryWh: number | null;
  chargedChargerWh: number | null;
  chargingCost: Money[] | null;
  maintenanceCost: Money[] | null;
  efficiency: { batteryPer100: number; chargerPer100: number | null; windows: number; uncorrectedWindows: number } | null;
}

interface Insights {
  vehicle: Vehicle;
  range: { from: string; to: string };
  efficiency: { windows: EfficiencyWindow[]; capacity: { capacityWh: number; source: "estimates" | "rated" } | null; medianChargingEfficiency: number | null };
  capacity: { estimates: CapacityPoint[]; forCorrection: { capacityWh: number; source: "estimates" | "rated" } | null };
  chargingEfficiency: { ac: ChargingEfficiencyPoint[]; dc: ChargingEfficiencyPoint[] };
  chargingPower: { ac: PowerPoint[]; dc: PowerPoint[] };
  chargerEnergyPerPoint: PerPointPoint[];
  cellSpread: SpreadPoint[];
  chargingCosts: {
    sessions: number;
    sessionsWithCost: number;
    sessionsWithoutCost: number;
    distance: number | null;
    byCurrency: Array<Money & { sessionsWithCost: number; chargerEnergyWh: number; costPerKwhMinor: number | null; costPerDistanceMinor: number | null }>;
  };
  maintenanceCosts: { services: number; paid: number; free: number; notRecorded: number; byCurrency: Money[] };
  runningCost: {
    distance: number | null;
    statement: string;
    sessionsWithoutCost: number;
    servicesWithoutCost: number;
    byCurrency: Array<Money & { chargingMinor: number; maintenanceMinor: number; costPerDistanceMinor: number | null }>;
  };
  monthly: { rows: MonthlyRow[] };
}

type RangeKey = "3" | "6" | "12" | "all";
const RANGE_LABEL: Record<RangeKey, string> = { "3": "3 months", "6": "6 months", "12": "12 months", all: "All time" };

function rangeFor(key: RangeKey): { from: string; to: string } {
  const to = new Date();
  const from = new Date();
  if (key === "all") from.setUTCFullYear(2000);
  else from.setUTCMonth(from.getUTCMonth() - Number(key));
  return { from: from.toISOString().slice(0, 10), to: to.toISOString().slice(0, 10) };
}

const one = (n: number) => n.toFixed(1);

const median = (values: number[]): number | null => {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
};

const moneyList = (items: Money[] | null) => (items && items.length > 0 ? items.map((m) => formatMoney(m.totalMinor, m.currency)).join(" + ") : "—");
const socRange = (a: number | null, b: number | null) => (a !== null && b !== null ? `${a}% to ${b}%` : "not recorded");
const monthLabel = (month: string) => new Date(`${month}-01T12:00:00Z`).toLocaleDateString("en-GB", { month: "short", year: "numeric", timeZone: "UTC" });

function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="stat">
      <span className="eyebrow">{label}</span>
      <span className="stat-value">{value}</span>
      {note ? <span className="muted small">{note}</span> : null}
    </div>
  );
}

export function InsightsScreen({ vehicle }: { vehicle: Vehicle }) {
  const [range, setRange] = useState<RangeKey>("12");
  const [data, setData] = useState<Insights | null>(null);
  const [error, setError] = useState<string | null>(null);
  const bounds = useMemo(() => rangeFor(range), [range]);
  const unit = vehicle.distanceUnit;

  useEffect(() => {
    setData(null);
    setError(null);
    get<Insights>(`/vehicles/${vehicle.id}/insights?from=${bounds.from}&to=${bounds.to}`)
      .then(setData)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : "Could not load the insights."));
  }, [vehicle.id, bounds]);

  if (error) return <Card title="Insights"><div className="banner banner-error" role="alert">{error}</div></Card>;
  if (!data) return <Card title="Insights"><p className="muted" role="status">Loading…</p></Card>;

  const windows = [...data.efficiency.windows].reverse();
  const latest = windows[0];
  const uncorrected = windows.filter((w) => w.correction === "uncorrected").length;
  const capacityLatest = data.capacity.estimates[data.capacity.estimates.length - 1];
  const rated = vehicle.ratedCapacityWh;

  return (
    <div className="stack">
      <Card title="Insights" aside={<span className="muted small">{formatDate(bounds.from)} to {formatDate(bounds.to)}</span>}>
        <p className="muted small">Worked out from your records, so correcting a record updates these. The range applies to the cost sections and the monthly table.</p>
        <Segmented label="Range" value={range} onChange={(v) => setRange(v as RangeKey)} options={(Object.keys(RANGE_LABEL) as RangeKey[]).map((k) => ({ value: k, label: RANGE_LABEL[k] }))} />
      </Card>

      <Card title="Energy efficiency">
        {latest ? (
          <>
            <div className="stats">
              <Stat label="Battery-side (energy the car used)" value={`${one(latest.batteryPer100)} kWh/100 ${unit}`} note={`Window ending ${formatDate(latest.endAt)}, ${formatDistance(Math.round(latest.distance), unit)}`} />
              <Stat
                label="Charger-side (what you pay for, with charging loss)"
                value={latest.chargerPer100 === null ? "Not available" : `${one(latest.chargerPer100)} kWh/100 ${unit}`}
                note={latest.chargerBasis === "window_sessions" ? "Scaled by this window's charging loss" : latest.chargerBasis === "vehicle_median" ? "Scaled by your typical charging loss" : latest.chargerBasis === "charged_energy" ? "From the energy charged in the window" : undefined}
              />
              <Stat label="Figure is" value={latest.correction === "corrected" ? "Corrected" : "Uncorrected"} note={latest.correction === "corrected" ? "Adjusted for the change in battery level between the two readings" : latest.uncorrectedReason === "soc_missing" ? "A battery level is missing at one end, so the change in stored energy could not be counted" : "No battery capacity is known, so the change in stored energy could not be counted"} />
            </div>
            <p className="muted small">
              Battery-side is driving efficiency (energy that left the battery). Charger-side adds what is lost charging, so it is what the electricity costs you. Single windows are noisy and vary with the season, so the monthly table below is the steadier view.
              {data.efficiency.capacity ? ` The correction used a battery capacity of ${formatKwh(data.efficiency.capacity.capacityWh)} (${data.efficiency.capacity.source === "estimates" ? "the median of your latest capacity estimates" : "the rated capacity"}).` : ""}
              {uncorrected > 0 ? ` ${uncorrected} of ${windows.length} window${windows.length === 1 ? " is" : "s are"} uncorrected.` : ""}
            </p>
            <div className="table-wrap">
              <table>
                <thead><tr><th>Window ended</th><th className="num">Distance</th><th className="num">Battery-side</th><th className="num">Charger-side</th><th>Basis</th></tr></thead>
                <tbody>
                  {windows.slice(0, 10).map((w) => (
                    <tr key={w.endAt}>
                      <td>{formatDate(w.endAt)}</td>
                      <td className="num">{formatDistance(Math.round(w.distance), unit)}</td>
                      <td className="num">{one(w.batteryPer100)}</td>
                      <td className="num">{w.chargerPer100 === null ? "—" : one(w.chargerPer100)}</td>
                      <td className="muted">{w.correction === "corrected" ? "corrected" : "uncorrected"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        ) : (
          <p className="muted">No efficiency yet. It needs odometer readings at least {50} {unit} apart, ideally with the battery level at each, and shows up as you record weekly checks and charges.</p>
        )}
      </Card>

      <Card title="Battery capacity (an estimate)">
        <p className="muted small">Estimated from the battery-side energy of charges that changed the car's displayed battery level by enough. It is not a state-of-health reading: the displayed level is rounded and not exact.</p>
        {capacityLatest ? (
          <>
            <div className="stats">
              <Stat label="Latest estimate" value={formatKwh(capacityLatest.capacityWh)} note={`From the ${formatDate(capacityLatest.observedAt)} ${capacityLatest.chargingType} charge, ${capacityLatest.startSocPercent}% to ${capacityLatest.endSocPercent}%`} />
              {rated ? <Stat label="Share of rated capacity" value={capacityLatest.shareOfRatedPercent === null ? "—" : `${capacityLatest.shareOfRatedPercent.toFixed(1)}%`} note={`Rated ${formatKwh(rated)}`} /> : null}
              {data.capacity.forCorrection ? <Stat label="Used for the efficiency correction" value={formatKwh(data.capacity.forCorrection.capacityWh)} note={data.capacity.forCorrection.source === "estimates" ? "Median of your latest estimates" : "The rated capacity"} /> : null}
            </div>
            <p className="muted small">{data.capacity.estimates.length} qualifying charge{data.capacity.estimates.length === 1 ? "" : "s"} so far. A single estimate can be off by several percent; look at the trend, not one number.</p>
          </>
        ) : (
          <p className="muted">
            No capacity estimate. It needs the energy into the battery as the car shows it, and charges where you gave only the battery levels cannot provide that (the energy was worked out from the rated capacity, so using it to estimate the capacity would be circular). A charge also has to raise the level by at least 30 points (set under Settings). The next section works with percentages only.
            {rated ? ` Efficiency figures use the rated capacity of ${formatKwh(rated)}.` : ""}
          </p>
        )}
      </Card>

      <Card title="Charger energy per 1% of battery">
        <p className="muted small">How much energy the charger delivers for each percentage point the battery level rises. It needs only the charger's figure and the battery level before and after, so it works with a car that shows no energy. If the battery loses capacity, or charging gets less efficient, it takes more energy for the same percentage, so a figure that creeps up over months is the thing to watch. It cannot tell the two causes apart. It is not a state-of-health reading.</p>
        {data.chargerEnergyPerPoint.length === 0 ? (
          <p className="muted">Nothing yet. Charges count when both battery levels are recorded and the level rose by at least 30 points.</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Type</th><th className="num">Charges</th><th className="num">Latest</th><th className="num">Typical</th><th className="num">First recorded</th><th className="num">Change since the first</th></tr></thead>
              <tbody>
                {(["AC", "DC"] as const).map((type) => {
                  const pts = data.chargerEnergyPerPoint.filter((p) => p.chargingType === type);
                  if (pts.length === 0) return null;
                  const latest = pts[pts.length - 1]!;
                  const first = pts[0]!;
                  const typical = median(pts.map((p) => p.kwhPerPoint))!;
                  const change = ((latest.kwhPerPoint - first.kwhPerPoint) / first.kwhPerPoint) * 100;
                  return (
                    <tr key={type}>
                      <td>{type}</td>
                      <td className="num">{pts.length}</td>
                      <td className="num">{latest.kwhPerPoint.toFixed(3)} kWh/%</td>
                      <td className="num">{typical.toFixed(3)} kWh/%</td>
                      <td className="num">{first.kwhPerPoint.toFixed(3)} kWh/%</td>
                      <td className="num">{pts.length < 6 ? "too few charges yet" : `${change >= 0 ? "+" : ""}${change.toFixed(1)}%`}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <p className="muted small">AC and DC are kept apart because they lose different amounts. The full trend is on the Trends screen.</p>
      </Card>

      <Card title="Charging efficiency and power">
        {data.chargingPower.ac.length + data.chargingPower.dc.length === 0 ? (
          <p className="muted">No charges recorded yet.</p>
        ) : (
          <>
            <p className="muted small">Charging efficiency is the energy into the battery divided by the energy from the charger, so it needs the figure the car shows for energy into the battery; where you gave only battery levels it says "needs energy from the car". Power is charger-side energy over the time taken (average) or the peak you recorded. Average power depends heavily on the battery-level range, so only compare charges that covered a similar range.</p>
            <div className="table-wrap">
              <table>
                <thead><tr><th>Type</th><th className="num">Charges</th><th className="num">Latest efficiency</th><th className="num">Typical efficiency</th><th className="num">Latest average power</th><th className="num">Latest peak</th><th>Latest battery range</th></tr></thead>
                <tbody>
                  {(["ac", "dc"] as const).map((kind) => {
                    const eff = data.chargingEfficiency[kind];
                    const pow = data.chargingPower[kind];
                    if (pow.length === 0) return null;
                    const lastPower = pow[pow.length - 1];
                    return (
                      <tr key={kind}>
                        <td>{kind.toUpperCase()}</td>
                        <td className="num">{pow.length}</td>
                        <td className="num">{eff.length === 0 ? "needs energy from the car" : `${eff[eff.length - 1]!.efficiencyPercent.toFixed(1)}%`}</td>
                        <td className="num">{eff.length === 0 ? "—" : `${median(eff.map((p) => p.efficiencyPercent))!.toFixed(1)}%`}</td>
                        <td className="num">{lastPower ? `${formatNumber(lastPower.averageKw)} kW` : "—"}</td>
                        <td className="num">{lastPower?.peakKw != null ? `${formatNumber(lastPower.peakKw)} kW` : "not recorded"}</td>
                        <td>{lastPower ? socRange(lastPower.startSocPercent, lastPower.endSocPercent) : "—"}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="muted small">See the full trends on the Trends screen: pick the AC or DC charging efficiency and power measurements.</p>
          </>
        )}
      </Card>

      <Card title="Battery cell voltage spread">
        <p className="muted small">Highest minus lowest cell voltage at a service, shown with the battery level at that visit, because the spread is only meaningful next to it. A growing spread at a similar level is worth asking the garage about; it is not a diagnosis.</p>
        {data.cellSpread.length === 0 ? (
          <p className="muted">No visit has both a minimum and a maximum cell voltage recorded yet.</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Visit</th><th className="num">Odometer</th><th className="num">Spread</th><th className="num">Battery level</th><th>Comparable with the one before?</th></tr></thead>
              <tbody>
                {data.cellSpread.map((p, i) => (
                  <tr key={p.observedAt}>
                    <td>{formatDate(p.observedAt)}</td>
                    <td className="num">{formatDistance(p.odometer, unit)}</td>
                    <td className="num">{(p.spreadVolts * 1000).toFixed(0)} mV</td>
                    <td className="num">{p.socPercent === null ? "not recorded" : `${p.socPercent}%`}</td>
                    <td className="muted">{i === 0 ? "first reading" : p.notComparableWithPrevious ? "no: battery levels differ too much" : "yes"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card title="Costs">
        <p className="muted small">For {formatDate(data.range.from)} to {formatDate(data.range.to)}. Charges or services with no cost recorded are counted separately and left out of totals, never treated as free.</p>
        <h3>Charging</h3>
        {data.chargingCosts.byCurrency.length === 0 ? (
          <p className="muted">No charging cost recorded in this range ({data.chargingCosts.sessions} charge{data.chargingCosts.sessions === 1 ? "" : "s"}, {data.chargingCosts.sessionsWithoutCost} without a cost).</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Currency</th><th className="num">Total</th><th className="num">Per kWh (charger-side)</th><th className="num">Per {unit}</th><th className="num">Charges with cost</th></tr></thead>
              <tbody>
                {data.chargingCosts.byCurrency.map((c) => (
                  <tr key={c.currency}>
                    <td>{c.currency}</td>
                    <td className="num">{formatMoney(c.totalMinor, c.currency)}</td>
                    <td className="num">{c.costPerKwhMinor === null ? "—" : formatMoney(c.costPerKwhMinor, c.currency)}</td>
                    <td className="num">{c.costPerDistanceMinor === null ? "needs two readings in range" : formatMoney(c.costPerDistanceMinor, c.currency)}</td>
                    <td className="num">{c.sessionsWithCost}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {data.chargingCosts.sessionsWithoutCost > 0 ? <p className="note">{data.chargingCosts.sessionsWithoutCost} charge{data.chargingCosts.sessionsWithoutCost === 1 ? " has" : "s have"} no cost recorded and {data.chargingCosts.sessionsWithoutCost === 1 ? "is" : "are"} not in the totals.</p> : null}

        <h3>Maintenance</h3>
        {data.maintenanceCosts.services === 0 ? (
          <p className="muted">No services in this range.</p>
        ) : (
          <p>
            {data.maintenanceCosts.services} service{data.maintenanceCosts.services === 1 ? "" : "s"}: {data.maintenanceCosts.paid} paid, {data.maintenanceCosts.free} free, {data.maintenanceCosts.notRecorded} with no cost recorded.{" "}
            {data.maintenanceCosts.byCurrency.length > 0 ? <strong>{moneyList(data.maintenanceCosts.byCurrency)}</strong> : null}
          </p>
        )}

        <h3>Running cost per {unit}</h3>
        {data.runningCost.byCurrency.length === 0 ? (
          <p className="muted">Nothing to total in this range.</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Currency</th><th className="num">Charging</th><th className="num">Maintenance</th><th className="num">Total</th><th className="num">Per {unit}</th></tr></thead>
              <tbody>
                {data.runningCost.byCurrency.map((c) => (
                  <tr key={c.currency}>
                    <td>{c.currency}</td>
                    <td className="num">{formatMoney(c.chargingMinor, c.currency)}</td>
                    <td className="num">{formatMoney(c.maintenanceMinor, c.currency)}</td>
                    <td className="num">{formatMoney(c.totalMinor, c.currency)}</td>
                    <td className="num">{c.costPerDistanceMinor === null ? "needs two readings in range" : formatMoney(c.costPerDistanceMinor, c.currency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="muted small">{data.runningCost.statement}</p>
      </Card>

      <Card title="Month by month">
        {data.monthly.rows.length === 0 ? (
          <p className="muted">No months in this range.</p>
        ) : (
          <>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Month</th><th className="num">Distance</th><th className="num">Charged, battery-side</th><th className="num">Charged, charger-side</th>
                    <th className="num">Charging cost</th><th className="num">Maintenance</th><th className="num">Efficiency, battery-side</th><th className="num">Efficiency, charger-side</th>
                  </tr>
                </thead>
                <tbody>
                  {[...data.monthly.rows].reverse().map((r) => (
                    <tr key={r.month}>
                      <td>{monthLabel(r.month)}</td>
                      <td className="num">{r.distance === null ? "—" : formatDistance(r.distance, unit)}</td>
                      <td className="num">{r.chargedBatteryWh === null ? "—" : formatKwh(r.chargedBatteryWh)}</td>
                      <td className="num">{r.chargedChargerWh === null ? "—" : formatKwh(r.chargedChargerWh)}</td>
                      <td className="num">{moneyList(r.chargingCost)}</td>
                      <td className="num">{moneyList(r.maintenanceCost)}</td>
                      <td className="num">{r.efficiency ? `${one(r.efficiency.batteryPer100)}${r.efficiency.uncorrectedWindows > 0 ? " *" : ""}` : "—"}</td>
                      <td className="num">{r.efficiency?.chargerPer100 != null ? one(r.efficiency.chargerPer100) : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="muted small">Efficiency is kWh per 100 {unit}, over the windows that <em>end</em> in the month, weighted by distance. A dash means there is nothing to report for that month; it is not zero. * includes windows that are uncorrected.</p>
          </>
        )}
      </Card>
    </div>
  );
}
