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
import uPlot from "uplot";
import "uplot/dist/uPlot.min.css";

export interface ChartPoint {
  x: number;
  y: number;
  label: string;
  detail: string;
}

interface Props {
  points: ChartPoint[];
  /** The smoothed value for each point, in the same order as `points` after sorting by x. */
  smoothed?: number[] | null;
  /** A straight-line projection: y = slope * x + intercept, drawn from the first point to endX. */
  projection?: { slope: number; intercept: number; endX: number } | null;
  xIsTime: boolean;
  xLabel: string;
  unit: string;
  lower: number | null;
  upper: number | null;
  ariaLabel: string;
  /** Index (in x order) of the point to ring, and what to do when one is clicked. */
  selectedIndex?: number | null;
  onSelect?: (index: number) => void;
}

const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

/** Re-renders when the colour theme changes, so the chart picks up the new colours. */
function useThemeTick(): number {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const bump = () => setTick((t) => t + 1);
    const observer = new MutationObserver(bump);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    media.addEventListener("change", bump);
    return () => {
      observer.disconnect();
      media.removeEventListener("change", bump);
    };
  }, []);
  return tick;
}

export function TrendChart({ points, smoothed, projection, xIsTime, xLabel, unit, lower, upper, ariaLabel, selectedIndex = null, onSelect }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const tip = useRef<HTMLDivElement>(null);
  const theme = useThemeTick();

  useEffect(() => {
    const el = host.current;
    if (!el || points.length === 0) return;
    const sorted = [...points].sort((a, b) => a.x - b.x);
    const dataXs = sorted.map((p) => p.x);
    // A projection adds one position past the last reading; every other series is empty there.
    const xs = projection ? [...dataXs, projection.endX] : dataXs;
    const pad0 = (values: number[]): Array<number | null> => (projection ? [...values, null] : values);
    const ys = sorted.map((p) => p.y);
    const accent = css("--accent") || "#0f9d8a";
    const muted = css("--muted") || "#667";
    const grid = css("--line") || "#ddd";
    const danger = css("--danger") || "#d33";
    const surface = css("--surface") || "#fff";

    const warn = css("--warn") || "#d90";
    const data: uPlot.AlignedData = [xs, pad0(ys) as number[]];
    // With smoothing on, the raw readings stay visible as dots and the smoothed line runs through them.
    const series: uPlot.Series[] = [
      {},
      smoothed
        ? { label: unit, stroke: "transparent", width: 0, points: { show: true, size: 7, fill: muted, stroke: muted, width: 1 } }
        : { label: unit, stroke: accent, width: 2, points: { show: true, size: 9, fill: surface, stroke: accent, width: 2 } },
    ];
    if (smoothed) {
      (data as unknown as Array<Array<number | null>>).push(pad0(smoothed));
      series.push({ label: "smoothed", stroke: accent, width: 2.5, points: { show: false } });
    }
    if (projection) {
      (data as unknown as Array<Array<number | null>>).push(xs.map((x) => (x < dataXs[0]! ? null : projection.slope * x + projection.intercept)));
      series.push({ label: "projection", stroke: warn, width: 1.5, dash: [3, 4], points: { show: false } });
    }
    // Limits are drawn as flat lines across the whole range, only when the metric defines them.
    for (const limit of [lower, upper]) {
      if (limit === null) continue;
      (data as unknown as number[][]).push(xs.map(() => limit));
      series.push({ label: "limit", stroke: danger, width: 1.5, dash: [6, 5], points: { show: false } });
    }

    // Keep the limits in view even when every reading is well inside them.
    const all = [...ys, ...(projection ? [projection.slope * projection.endX + projection.intercept] : []), ...(lower === null ? [] : [lower]), ...(upper === null ? [] : [upper])];
    const lo = Math.min(...all);
    const hi = Math.max(...all);
    const pad = (hi - lo || Math.abs(hi) || 1) * 0.12;

    const options: uPlot.Options = {
      width: el.clientWidth || 600,
      height: 340,
      legend: { show: false },
      cursor: { points: { size: 11 }, drag: { x: false, y: false } },
      scales: {
        x: { time: xIsTime, range: xs.length === 1 ? [xs[0]! - (xIsTime ? 86400 : 50), xs[0]! + (xIsTime ? 86400 : 50)] : undefined },
        y: { range: [lo - pad, hi + pad] },
      },
      axes: [
        { stroke: muted, grid: { stroke: grid, width: 1 }, ticks: { stroke: grid }, label: xLabel, labelFont: "500 12px Geist Variable, sans-serif", font: "12px Geist Variable, sans-serif" },
        { stroke: muted, grid: { stroke: grid, width: 1 }, ticks: { stroke: grid }, size: 64, font: "12px Geist Variable, sans-serif" },
      ],
      series,
      hooks: {
        ready: [
          (u) => {
            u.over.style.cursor = onSelect ? "pointer" : "default";
            // Select on release (not "click", which uPlot swallows after any pointer movement), unless it was a drag.
            let down: { x: number; y: number } | null = null;
            u.over.addEventListener("mousedown", (e) => {
              down = { x: e.clientX, y: e.clientY };
            });
            u.over.addEventListener("mouseup", (e) => {
              if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5) return;
              // Normally the hovered point; when there is no hover yet, the point nearest the pointer.
              const index = u.cursor.idx ?? u.posToIdx(e.offsetX);
              if (onSelect && index !== null && index !== undefined && index < sorted.length) onSelect(index);
            });
          },
        ],
        draw: [
          (u) => {
            if (selectedIndex === null || selectedIndex >= sorted.length) return;
            const p = sorted[selectedIndex]!;
            const cx = u.valToPos(p.x, "x", true);
            const cy = u.valToPos(p.y, "y", true);
            u.ctx.save();
            u.ctx.beginPath();
            u.ctx.arc(cx, cy, 9 * devicePixelRatio, 0, Math.PI * 2);
            u.ctx.lineWidth = 2.5 * devicePixelRatio;
            u.ctx.strokeStyle = accent;
            u.ctx.stroke();
            u.ctx.restore();
          },
        ],
        setCursor: [
          (u) => {
            const t = tip.current;
            if (!t) return;
            const index = u.cursor.idx;
            if (index === null || index === undefined || u.cursor.left === undefined || u.cursor.left < 0) {
              t.style.display = "none";
              return;
            }
            const point = sorted[index];
            if (!point) {
              t.style.display = "none";
              return;
            }
            t.replaceChildren();
            const strong = document.createElement("strong");
            strong.textContent = `${point.y} ${unit}`;
            const when = document.createElement("div");
            when.textContent = point.label;
            const detail = document.createElement("div");
            detail.textContent = point.detail;
            t.append(strong, when, detail);
            t.style.display = "block";
            const left = Math.min(Math.max((u.cursor.left ?? 0) + 14, 0), u.over.clientWidth - 170);
            t.style.left = `${left + u.over.offsetLeft}px`;
            t.style.top = `${Math.max((u.cursor.top ?? 0) - 10, 0) + u.over.offsetTop}px`;
          },
        ],
      },
    };

    const plot = new uPlot(options, data, el);
    const resize = new ResizeObserver(() => plot.setSize({ width: el.clientWidth, height: 340 }));
    resize.observe(el);
    return () => {
      resize.disconnect();
      plot.destroy();
    };
  }, [points, smoothed, projection, xIsTime, xLabel, unit, lower, upper, theme, selectedIndex, onSelect]);

  return (
    <div className="chart-wrap" role="img" aria-label={ariaLabel}>
      <div ref={host} />
      <div ref={tip} className="chart-tip" style={{ display: "none" }} />
    </div>
  );
}

export interface OverlaySeries {
  label: string;
  color: string;
  points: ChartPoint[];
}

/** Several measurements that share a unit, drawn on one shared axis. Each is its own colour and shape. */
export function OverlayChart({ series, xIsTime, xLabel, unit, ariaLabel }: { series: OverlaySeries[]; xIsTime: boolean; xLabel: string; unit: string; ariaLabel: string }) {
  const host = useRef<HTMLDivElement>(null);
  const tip = useRef<HTMLDivElement>(null);
  const theme = useThemeTick();

  useEffect(() => {
    const el = host.current;
    const all = series.flatMap((s) => s.points);
    if (!el || all.length === 0) return;
    const xs = Array.from(new Set(all.map((p) => p.x))).sort((a, b) => a - b);
    const lookup = series.map((s) => new Map(s.points.map((p) => [p.x, p])));
    const data: uPlot.AlignedData = [xs, ...series.map((_, i) => xs.map((x) => lookup[i]!.get(x)?.y ?? null))] as uPlot.AlignedData;
    const muted = css("--muted") || "#667";
    const grid = css("--line") || "#ddd";
    const surface = css("--surface") || "#fff";
    const ys = all.map((p) => p.y);
    const lo = Math.min(...ys);
    const hi = Math.max(...ys);
    const pad = (hi - lo || Math.abs(hi) || 1) * 0.12;

    const options: uPlot.Options = {
      width: el.clientWidth || 600,
      height: 340,
      legend: { show: false },
      cursor: { points: { size: 11 }, drag: { x: false, y: false } },
      scales: { x: { time: xIsTime }, y: { range: [lo - pad, hi + pad] } },
      axes: [
        { stroke: muted, grid: { stroke: grid, width: 1 }, ticks: { stroke: grid }, label: xLabel, labelFont: "500 12px Geist Variable, sans-serif", font: "12px Geist Variable, sans-serif" },
        { stroke: muted, grid: { stroke: grid, width: 1 }, ticks: { stroke: grid }, size: 64, font: "12px Geist Variable, sans-serif" },
      ],
      series: [
        {},
        ...series.map((s, i): uPlot.Series => ({
          label: s.label,
          stroke: s.color,
          width: 2,
          spanGaps: true,
          // Alternate marker sizes so series stay distinguishable without relying on colour alone.
          points: { show: true, size: 8 + (i % 2) * 2, fill: i % 2 === 0 ? surface : s.color, stroke: s.color, width: 2 },
        })),
      ],
      hooks: {
        setCursor: [
          (u) => {
            const t = tip.current;
            if (!t) return;
            const index = u.cursor.idx;
            if (index === null || index === undefined || u.cursor.left === undefined || u.cursor.left < 0) {
              t.style.display = "none";
              return;
            }
            const x = xs[index]!;
            const rows = series.flatMap((s, i) => {
              const p = lookup[i]!.get(x);
              return p ? [{ s, p }] : [];
            });
            if (rows.length === 0) {
              t.style.display = "none";
              return;
            }
            t.replaceChildren();
            const heading = document.createElement("div");
            heading.textContent = rows[0]!.p.label;
            t.append(heading);
            for (const { s, p } of rows) {
              const line = document.createElement("div");
              const dot = document.createElement("span");
              dot.className = "swatch";
              dot.style.background = s.color;
              const strong = document.createElement("strong");
              strong.textContent = `${p.y} ${unit}`;
              line.append(dot, `${s.label} `, strong);
              t.append(line);
            }
            t.style.display = "block";
            const left = Math.min(Math.max((u.cursor.left ?? 0) + 14, 0), u.over.clientWidth - 200);
            t.style.left = `${left + u.over.offsetLeft}px`;
            t.style.top = `${Math.max((u.cursor.top ?? 0) - 10, 0) + u.over.offsetTop}px`;
          },
        ],
      },
    };
    const plot = new uPlot(options, data, el);
    const resize = new ResizeObserver(() => plot.setSize({ width: el.clientWidth, height: 340 }));
    resize.observe(el);
    return () => {
      resize.disconnect();
      plot.destroy();
    };
  }, [series, xIsTime, xLabel, unit, theme]);

  return (
    <div className="chart-wrap" role="img" aria-label={ariaLabel}>
      <div ref={host} />
      <div ref={tip} className="chart-tip" style={{ display: "none" }} />
    </div>
  );
}
