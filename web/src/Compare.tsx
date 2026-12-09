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
import { formatDate, formatDistance } from "./format";
import { OverlayChart, type ChartPoint, type OverlaySeries } from "./TrendChart";
import type { MetricHistory, MetricListItem, Vehicle } from "./types";
import { Card, Segmented } from "./ui";

// Colours chosen to stay apart from one another in both themes; the marker style also alternates.
const COLORS = ["#2bb5a0", "#e0a030", "#6f9cf0", "#d9739f", "#8cc152", "#a98bf0"];

const unitOf = (item: MetricListItem, distance: string) => item.unit.replace("{distance}", distance);

type Range = "3" | "6" | "12" | "all";
const RANGE_LABEL: Record<Range, string> = { "3": "3 months", "6": "6 months", "12": "12 months", all: "All" };

/** Overlays measurements that share a unit on one chart. Mixed units are refused, with the reason. */
export function Compare({ vehicle, metrics }: { vehicle: Vehicle; metrics: MetricListItem[] }) {
  const withData = metrics.filter((m) => m.pointCount > 0);
  const [ids, setIds] = useState<string[]>([]);
  const [histories, setHistories] = useState<Record<string, MetricHistory>>({});
  const [refusal, setRefusal] = useState<string | null>(null);
  const [axis, setAxis] = useState<"odometer" | "time">("time");
  const [range, setRange] = useState<Range>("all");

  useEffect(() => {
    for (const id of ids) {
      if (histories[id]) continue;
      get<MetricHistory>(`/vehicles/${vehicle.id}/metrics/${encodeURIComponent(id)}/history`)
        .then((h) => setHistories((all) => ({ ...all, [id]: h })))
        .catch(() => setRefusal("Could not load one of the measurements."));
    }
  }, [ids, histories, vehicle.id]);

  function toggle(item: MetricListItem) {
    const id = item.metric.id;
    setRefusal(null);
    if (ids.includes(id)) {
      setIds(ids.filter((x) => x !== id));
      return;
    }
    const first = withData.find((m) => m.metric.id === ids[0]);
    if (first && unitOf(first, vehicle.distanceUnit) !== unitOf(item, vehicle.distanceUnit)) {
      setRefusal(
        `${item.metric.name} is measured in ${unitOf(item, vehicle.distanceUnit)}, but ${first.metric.name} is in ${unitOf(first, vehicle.distanceUnit)}. Only measurements with the same unit can share a chart.`,
      );
      return;
    }
    setIds([...ids, id]);
  }

  const unit = ids.length > 0 ? unitOf(withData.find((m) => m.metric.id === ids[0])!, vehicle.distanceUnit) : "";

  const { series, omitted } = useMemo(() => {
    let skipped = 0;
    const from = new Date();
    if (range !== "all") from.setMonth(from.getMonth() - Number(range));
    const out: OverlaySeries[] = [];
    ids.forEach((id, i) => {
      const h = histories[id];
      if (!h) return;
      const hasPhases = h.points.some((p) => p.phase !== null);
      let pts = h.points.filter((p) => (range === "all" ? true : new Date(p.observedAt) >= from));
      if (hasPhases) pts = pts.filter((p) => p.phase !== "before");
      const onAxis = axis === "odometer" ? pts.filter((p) => p.odometer !== null) : pts;
      skipped += pts.length - onAxis.length;
      const points: ChartPoint[] = onAxis.map((p) => ({
        x: axis === "odometer" ? p.odometer! : Math.floor(new Date(p.observedAt).getTime() / 1000),
        y: p.value,
        label: formatDate(p.observedAt),
        detail: p.odometer !== null ? formatDistance(p.odometer, vehicle.distanceUnit) : "",
      }));
      points.sort((a, b) => a.x - b.x);
      out.push({ label: h.metric.name, color: COLORS[i % COLORS.length]!, points });
    });
    return { series: out, omitted: skipped };
  }, [ids, histories, axis, range, vehicle.distanceUnit]);

  const drawn = series.reduce((n, s) => n + s.points.length, 0);

  return (
    <div className="stack">
      <Card title="Compare measurements">
        <p className="muted small">Pick two or more measurements with the same unit, for example the four tyres' tread depth, to see them on one chart.</p>
        <div className="chips" role="group" aria-label="Measurements to compare">
          {withData.map((m) => {
            const index = ids.indexOf(m.metric.id);
            return (
              <button key={m.metric.id} type="button" className="chip-toggle plain" aria-pressed={index >= 0} onClick={() => toggle(m)}>
                {index >= 0 ? <span className="swatch" style={{ background: COLORS[index % COLORS.length] }} aria-hidden="true" /> : null}
                {m.metric.name} <span className="muted small">{unitOf(m, vehicle.distanceUnit)}</span>
              </button>
            );
          })}
        </div>
        {refusal ? <div className="banner banner-warning" role="alert">{refusal}</div> : null}
      </Card>

      {ids.length > 0 ? (
        <Card title={unit ? `Shared unit: ${unit}` : "Comparison"}>
          <div className="chart-controls">
            <Segmented label="Horizontal axis" value={axis} onChange={(v) => setAxis(v as "odometer" | "time")} options={[{ value: "odometer", label: "Odometer" }, { value: "time", label: "Date" }]} />
            <Segmented label="Range" value={range} onChange={(v) => setRange(v as Range)} options={(Object.keys(RANGE_LABEL) as Range[]).map((k) => ({ value: k, label: RANGE_LABEL[k] }))} />
          </div>
          {drawn === 0 ? (
            <div className="empty-chart"><p>{ids.some((id) => !histories[id]) ? "Loading…" : "No readings to show with these choices."}</p></div>
          ) : (
            <OverlayChart series={series} xIsTime={axis === "time"} xLabel={axis === "odometer" ? `Odometer (${vehicle.distanceUnit})` : "Date"} unit={unit} ariaLabel={`${series.map((s) => s.label).join(", ")} compared`} />
          )}
          <ul className="legend">
            {series.map((s) => (
              <li key={s.label}>
                <span className="swatch" style={{ background: s.color }} aria-hidden="true" />
                {s.label} <span className="muted small">({s.points.length} readings)</span>
              </li>
            ))}
          </ul>
          {omitted > 0 ? <p className="note">{omitted} reading{omitted === 1 ? " has" : "s have"} no odometer value and {omitted === 1 ? "is" : "are"} left out of this view.</p> : null}
          {ids.length === 1 ? <p className="muted small">Pick another measurement with the same unit to compare.</p> : null}
        </Card>
      ) : null}
    </div>
  );
}
