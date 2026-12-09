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

import { useCallback, useEffect, useMemo, useState } from "react";
import { get } from "./api";
import { formatDate, formatDistance } from "./format";
import { TrendChart, type ChartPoint } from "./TrendChart";
import { Compare } from "./Compare";
import { project, rollingMedian } from "./trendMath";
import type { MetricHistory, MetricListItem, MetricPoint, ServiceRecord, Vehicle } from "./types";
import { Card, Input, Segmented } from "./ui";

type Range = "3" | "6" | "12" | "all";
const RANGE_LABEL: Record<Range, string> = { "3": "3 months", "6": "6 months", "12": "12 months", all: "All" };
/** Smoothing is offered only once there are enough readings for it to mean something. */
const SMOOTHING_MIN_POINTS = 10;

type ViewMode = "chart" | "table";
type TrendPoint = ChartPoint & { point: MetricPoint; key: string };

const REST_LABEL = { at_rest: "At rest", not_at_rest: "Not at rest" } as const;

/** Where a point came from: its facts, and links to the service record and documents behind it. */
function Evidence({ point, unit, vehicle, onClose }: { point: MetricPoint; unit: string; vehicle: Vehicle; onClose: () => void }) {
  const [record, setRecord] = useState<ServiceRecord | null>(null);
  const [failed, setFailed] = useState(false);
  const recordId = point.serviceRecordId;

  useEffect(() => {
    setRecord(null);
    setFailed(false);
    if (!recordId) return;
    get<ServiceRecord>(`/service-records/${recordId}`).then(setRecord).catch(() => setFailed(true));
  }, [recordId]);

  const facts: Array<[string, string]> = [
    ["Recorded", formatDate(point.observedAt)],
    ["Odometer", point.odometer !== null ? formatDistance(point.odometer, vehicle.distanceUnit) : "Not recorded"],
    ["Source", point.source ? titleCase(point.source) : "Not recorded"],
    ["Method", point.method ?? "Not recorded"],
  ];
  if (point.phase) facts.push(["Phase", titleCase(point.phase)]);
  if (point.groupLabel) facts.push(["Group", point.groupLabel]);
  if (point.restState) facts.push(["Car state", REST_LABEL[point.restState]]);
  if (point.socPercent !== null && point.socPercent !== undefined) facts.push(["Battery level", `${point.socPercent}%`]);
  if (point.temperatureC !== null && point.temperatureC !== undefined) facts.push(["Temperature", `${point.temperatureC} °C`]);

  return (
    <section className="evidence" aria-label="Where this reading came from">
      <div className="evidence-head">
        <strong>
          {point.value} {unit}
        </strong>
        <button type="button" className="secondary" onClick={onClose}>Close</button>
      </div>
      <dl className="facts">
        {facts.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      {recordId ? (
        failed ? (
          <p className="muted small">The service record behind this reading could not be loaded; it may have been deleted.</p>
        ) : record ? (
          <div className="evidence-record">
            <span className="eyebrow">From the service record</span>
            <p>
              <a href={`#/service/${record.id}`}>
                {formatDate(record.date)} at {record.provider}
              </a>
              {record.jobNumber ? ` · job ${record.jobNumber}` : ""}
            </p>
            {record.attachments.length > 0 ? (
              <ul className="file-list">
                {record.attachments.map((a) => (
                  <li key={a.id} className="file-item">
                    <a className="name" href={`/api/attachments/${a.id}`} target="_blank" rel="noopener noreferrer">
                      {a.originalName}
                    </a>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted small">No documents were attached to this record.</p>
            )}
          </div>
        ) : (
          <p className="muted small" role="status">Loading the service record…</p>
        )
      ) : (
        <p className="muted small">{point.measurementId ? "Recorded directly, not from a service record." : "Worked out by the app from your charges and odometer readings."}</p>
      )}
    </section>
  );
}

const titleCase = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function Trends({ vehicle }: { vehicle: Vehicle }) {
  const [metrics, setMetrics] = useState<MetricListItem[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [history, setHistory] = useState<MetricHistory | null>(null);
  const [axis, setAxis] = useState<"odometer" | "time">("odometer");
  const [source, setSource] = useState("");
  const [showBefore, setShowBefore] = useState(false);
  const [range, setRange] = useState<Range>("all");
  const [smooth, setSmooth] = useState(false);
  const [minPoints, setMinPoints] = useState(4);
  const [mode, setMode] = useState<ViewMode>("chart");
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [compare, setCompare] = useState(false);
  const [rest, setRest] = useState("");
  const [socMin, setSocMin] = useState("");
  const [socMax, setSocMax] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setMetrics(null);
    setSelected(null);
    get<MetricListItem[]>(`/vehicles/${vehicle.id}/metrics`)
      .then((list) => {
        setMetrics(list);
        const first = list.find((m) => m.pointCount > 0);
        if (first) setSelected(first.metric.id);
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : "Could not load the metrics."));
  }, [vehicle.id]);

  useEffect(() => {
    get<Array<{ key: string; value: number }>>("/settings")
      .then((all) => setMinPoints(all.find((s) => s.key === "projectionMinPoints")?.value ?? 4))
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!selected) {
      setHistory(null);
      return;
    }
    setHistory(null);
    setSource("");
    setShowBefore(false);
    setSmooth(false);
    setSelectedKey(null);
    setRest("");
    setSocMin("");
    setSocMax("");
    get<MetricHistory>(`/vehicles/${vehicle.id}/metrics/${encodeURIComponent(selected)}/history`)
      .then((h) => {
        setHistory(h);
        setAxis(h.metric.xAxis);
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : "Could not load the readings."));
  }, [vehicle.id, selected]);

  const view = useMemo(() => {
    if (!history) return null;
    const hasPhases = history.points.some((p) => p.phase !== null);
    const sources = Array.from(new Set(history.points.map((p) => p.source).filter((s): s is string => s !== null)));
    let pts = history.points;
    let rangeFrom: Date | null = null;
    if (range !== "all") {
      rangeFrom = new Date();
      rangeFrom.setMonth(rangeFrom.getMonth() - Number(range));
      pts = pts.filter((p) => new Date(p.observedAt) >= rangeFrom!);
    }
    const inRange = pts.length;
    // The context filter: the conditions a reading was taken in. Readings it hides are counted, never silently dropped.
    const hasRest = history.points.some((p) => p.restState !== null);
    const hasSoc = history.points.some((p) => p.socPercent !== null && p.socPercent !== undefined);
    const beforeContext = pts.length;
    if (rest) pts = pts.filter((p) => p.restState === rest);
    const lo = socMin.trim() === "" ? null : Number(socMin);
    const hi = socMax.trim() === "" ? null : Number(socMax);
    if (lo !== null && !Number.isNaN(lo)) pts = pts.filter((p) => p.socPercent !== null && p.socPercent !== undefined && p.socPercent >= lo);
    if (hi !== null && !Number.isNaN(hi)) pts = pts.filter((p) => p.socPercent !== null && p.socPercent !== undefined && p.socPercent <= hi);
    const contextHidden = beforeContext - pts.length;
    if (hasPhases && !showBefore) pts = pts.filter((p) => p.phase !== "before");
    if (source) pts = pts.filter((p) => p.source === source);
    const onAxis = axis === "odometer" ? pts.filter((p) => p.odometer !== null) : pts;
    const omitted = pts.length - onAxis.length;
    const chartPoints: TrendPoint[] = onAxis
      .map((p) => ({
        point: p,
        key: p.measurementId ?? `computed:${p.observedAt}`,
        x: axis === "odometer" ? p.odometer! : Math.floor(new Date(p.observedAt).getTime() / 1000),
        y: p.value,
        label: formatDate(p.observedAt),
        detail: [p.odometer !== null ? formatDistance(p.odometer, vehicle.distanceUnit) : "no odometer", p.source, p.phase].filter(Boolean).join(" · "),
      }))
      .sort((a, b) => a.x - b.x);

    const canSmooth = chartPoints.length >= SMOOTHING_MIN_POINTS;
    const smoothed = smooth && canSmooth ? rollingMedian(chartPoints.map((p) => p.y)) : null;
    const projection = project(chartPoints.map((p) => ({ x: p.x, y: p.y })), minPoints, history.metric.lowerLimit, history.metric.upperLimit);
    const first = chartPoints[0];
    const last = chartPoints[chartPoints.length - 1];
    return { hasPhases, hasRest, hasSoc, contextHidden, sources, chartPoints, omitted, inRange, canSmooth, smoothed, projection, rangeFrom, first, last };
  }, [history, axis, source, showBefore, range, smooth, minPoints, rest, socMin, socMax, vehicle.distanceUnit]);

  const chartPoints = view?.chartPoints;
  const selectIndex = useCallback((index: number) => setSelectedKey(chartPoints?.[index]?.key ?? null), [chartPoints]);
  const selectedIndex = chartPoints && selectedKey ? chartPoints.findIndex((p) => p.key === selectedKey) : -1;
  const selected_point = selectedIndex >= 0 ? chartPoints![selectedIndex]!.point : null;

  if (error) return <Card title="Trends"><div className="banner banner-error" role="alert">{error}</div></Card>;
  if (metrics === null) return <Card title="Trends"><p className="muted" role="status">Loading…</p></Card>;

  const withData = metrics.filter((m) => m.pointCount > 0);
  if (withData.length === 0) {
    return (
      <Card title="Trends">
        <p className="muted">Nothing to chart yet. Readings appear here as you record weekly checks, charges and services, for example the 12V battery voltage in a weekly check.</p>
      </Card>
    );
  }

  const current = metrics.find((m) => m.metric.id === selected);
  const unit = history?.unit ?? current?.unit ?? "";

  const modeSwitch = (
    <Segmented
      label="Show"
      value={compare ? "compare" : "single"}
      onChange={(v) => setCompare(v === "compare")}
      options={[
        { value: "single", label: "One measurement" },
        { value: "compare", label: "Compare" },
      ]}
    />
  );

  if (compare) {
    return (
      <div className="stack">
        <Card title="Trends">{modeSwitch}</Card>
        <Compare vehicle={vehicle} metrics={metrics} />
      </div>
    );
  }

  return (
    <div className="stack">
      <Card title="Trends">
        {modeSwitch}
        <p className="muted small">Pick a measurement to see how it has moved. Each dot is one reading.</p>
        <div className="chips" role="group" aria-label="Measurement">
          {withData.map((m) => (
            <button key={m.metric.id} type="button" className="chip-toggle plain" aria-pressed={m.metric.id === selected} onClick={() => setSelected(m.metric.id)}>
              {m.metric.name} <span className="muted small">({m.pointCount})</span>
            </button>
          ))}
        </div>
      </Card>

      {history && view && current ? (
        <Card title={titleCase(history.metric.name)} aside={<span className="muted small">{unit.replace("{distance}", vehicle.distanceUnit)}</span>}>
          <div className="chart-controls">
            <Segmented
              label="Horizontal axis"
              value={axis}
              onChange={(v) => setAxis(v as "odometer" | "time")}
              options={[
                { value: "odometer", label: "Odometer" },
                { value: "time", label: "Date" },
              ]}
            />
            {view.sources.length > 1 ? (
              <Segmented
                label="Source"
                value={source}
                onChange={setSource}
                options={[{ value: "", label: "All" }, ...view.sources.map((s) => ({ value: s, label: titleCase(s) }))]}
              />
            ) : null}
            <Segmented
              label="Range"
              value={range}
              onChange={(v) => setRange(v as Range)}
              options={(Object.keys(RANGE_LABEL) as Range[]).map((k) => ({ value: k, label: RANGE_LABEL[k] }))}
            />
            {view.canSmooth ? (
              <label className="check">
                <input type="checkbox" checked={smooth} onChange={(e) => setSmooth(e.target.checked)} />
                <span>Smooth (rolling median)</span>
              </label>
            ) : null}
            {view.hasRest ? (
              <Segmented
                label="Car state"
                value={rest}
                onChange={setRest}
                options={[
                  { value: "", label: "All" },
                  { value: "at_rest", label: "At rest" },
                  { value: "not_at_rest", label: "Not at rest" },
                ]}
              />
            ) : null}
            {view.hasSoc ? (
              <div className="range-inputs">
                <Input label="Battery from" suffix="%" type="number" min="0" max="100" value={socMin} onChange={setSocMin} />
                <Input label="to" suffix="%" type="number" min="0" max="100" value={socMax} onChange={setSocMax} />
              </div>
            ) : null}
            <Segmented
              label="View"
              value={mode}
              onChange={(v) => setMode(v as ViewMode)}
              options={[
                { value: "chart", label: "Chart" },
                { value: "table", label: "Table" },
              ]}
            />
            {view.hasPhases ? (
              <label className="check">
                <input type="checkbox" checked={showBefore} onChange={(e) => setShowBefore(e.target.checked)} />
                <span>Also show the "before" readings</span>
              </label>
            ) : null}
          </div>

          {view.chartPoints.length === 0 ? (
            <div className="empty-chart">
              {history.points.length === 0 ? (
                <p>No readings exist for this measurement yet. {history.computed ? "It is worked out from your charges and odometer readings." : "Record one in a weekly check or a service, and it appears here."}</p>
              ) : view.inRange === 0 && range !== "all" ? (
                <p>No readings in the last {RANGE_LABEL[range]}. Choose a longer range to see older ones.</p>
              ) : view.omitted > 0 ? (
                <p>These readings have no odometer value. Switch the axis to Date to see them.</p>
              ) : (
                <p>No readings match these choices.</p>
              )}
            </div>
          ) : mode === "table" ? (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Date</th>
                    <th className="num">Odometer</th>
                    <th className="num">Value ({unit.replace("{distance}", vehicle.distanceUnit)})</th>
                    <th>Source</th>
                    <th>Note</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {[...view.chartPoints].reverse().map((p) => (
                    <tr key={p.key} className={p.key === selectedKey ? "selected-row" : undefined}>
                      <td>{p.label}</td>
                      <td className="num">{p.point.odometer !== null ? formatDistance(p.point.odometer, vehicle.distanceUnit) : "—"}</td>
                      <td className="num">{p.y}</td>
                      <td>{p.point.source ?? "—"}</td>
                      <td className="muted">{[p.point.phase, p.point.groupLabel, p.point.restState ? REST_LABEL[p.point.restState].toLowerCase() : null].filter(Boolean).join(" · ")}</td>
                      <td>
                        <button type="button" className="link" onClick={() => setSelectedKey(p.key === selectedKey ? null : p.key)} aria-pressed={p.key === selectedKey}>
                          Where from?
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <TrendChart
              selectedIndex={selectedIndex >= 0 ? selectedIndex : null}
              onSelect={selectIndex}
              points={view.chartPoints}
              smoothed={view.smoothed}
              projection={view.projection ? { slope: view.projection.fit.slope, intercept: view.projection.fit.intercept, endX: view.projection.endX } : null}
              xIsTime={axis === "time"}
              xLabel={axis === "odometer" ? `Odometer (${vehicle.distanceUnit})` : "Date"}
              unit={unit.replace("{distance}", vehicle.distanceUnit)}
              lower={history.metric.lowerLimit}
              upper={history.metric.upperLimit}
              ariaLabel={`${history.metric.name}: ${view.chartPoints.length} readings`}
            />
          )}

          {selected_point ? <Evidence point={selected_point} unit={unit.replace("{distance}", vehicle.distanceUnit)} vehicle={vehicle} onClose={() => setSelectedKey(null)} /> : mode === "chart" && view.chartPoints.length > 0 ? <p className="muted small">Click a point to see where it came from.</p> : null}

          <div className="chart-notes">
            {view.contextHidden > 0 ? <p className="note">{view.contextHidden} reading{view.contextHidden === 1 ? " is" : "s are"} hidden by the car state / battery level filter.</p> : null}
            {view.omitted > 0 ? <p className="note">{view.omitted} reading{view.omitted === 1 ? " has" : "s have"} no odometer value and {view.omitted === 1 ? "is" : "are"} left out of this view.</p> : null}
            {history.metric.lowerLimit !== null || history.metric.upperLimit !== null ? (
              <p className="muted small">
                Dashed line{history.metric.lowerLimit !== null && history.metric.upperLimit !== null ? "s mark" : " marks"} the limit{history.metric.lowerLimit !== null && history.metric.upperLimit !== null ? "s" : ""}:{" "}
                {[history.metric.lowerLimit !== null ? `lower ${history.metric.lowerLimit}` : null, history.metric.upperLimit !== null ? `upper ${history.metric.upperLimit}` : null].filter(Boolean).join(", ")}.
              </p>
            ) : null}
            {view.chartPoints.length > 0 ? (
              <p className="muted small">
                Showing {range === "all" ? "all readings" : `the last ${RANGE_LABEL[range]}`}
                {view.first && view.last && view.first !== view.last ? `, ${view.first.label} to ${view.last.label}` : ""}.
              </p>
            ) : null}
            {view.chartPoints.length === 1 ? <p className="muted small">One reading so far. A direction needs more.</p> : null}
            {view.chartPoints.length > 1 && !view.projection ? (
              <p className="muted small">Not enough readings for a projection yet: it needs at least {minPoints}, and there {view.chartPoints.length === 1 ? "is" : "are"} {view.chartPoints.length}.</p>
            ) : null}
            {view.projection ? (
              <p className="muted small">
                Dotted line: a straight-line projection through {view.chartPoints.length} readings. It is a rough guide, not a prediction.
                {view.projection.fit.r2 < 0.5 ? " The readings are scattered, so the line fits them poorly." : ""}
                {view.projection.crossing
                  ? ` At this pace it reaches the ${view.projection.crossing.limit} limit (${view.projection.crossing.value}) at about ${
                      axis === "odometer" ? formatDistance(Math.round(view.projection.crossing.x), vehicle.distanceUnit) : formatDate(new Date(view.projection.crossing.x * 1000).toISOString())
                    }.`
                  : ""}
              </p>
            ) : null}
            {smooth && view.smoothed ? <p className="muted small">The line is a rolling median of 5 readings; the grey dots are the raw readings.{history.metric.name.toLowerCase().includes("energy efficiency") ? " Efficiency varies with the season, so compare like months with like." : ""}</p> : null}
          </div>
        </Card>
      ) : (
        <Card title="Loading"><p className="muted" role="status">Loading…</p></Card>
      )}
    </div>
  );
}
