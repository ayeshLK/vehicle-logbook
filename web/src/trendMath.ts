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

// The arithmetic behind the trend charts. Pure functions with no browser dependencies, so they are tested in tests/web.

export interface XY {
  x: number;
  y: number;
}

export interface LineFit {
  slope: number;
  intercept: number;
  /** How closely a straight line describes the points: 1 is a perfect line, near 0 is no relationship. */
  r2: number;
}

/** Least-squares straight line through the points, or null when it cannot be drawn (fewer than 2 points or all at one x). */
export function linearFit(points: XY[]): LineFit | null {
  const n = points.length;
  if (n < 2) return null;
  const mx = points.reduce((s, p) => s + p.x, 0) / n;
  const my = points.reduce((s, p) => s + p.y, 0) / n;
  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (const p of points) {
    sxx += (p.x - mx) ** 2;
    sxy += (p.x - mx) * (p.y - my);
    syy += (p.y - my) ** 2;
  }
  if (sxx === 0) return null;
  const slope = sxy / sxx;
  return { slope, intercept: my - slope * mx, r2: syy === 0 ? 1 : (sxy * sxy) / (sxx * syy) };
}

/** The median of each point's neighbourhood (a centred window that shrinks at the ends), in the same order. */
export function rollingMedian(values: number[], window = 5): number[] {
  const half = Math.floor(window / 2);
  return values.map((_, i) => {
    const slice = values.slice(Math.max(0, i - half), Math.min(values.length, i + half + 1)).sort((a, b) => a - b);
    const mid = Math.floor(slice.length / 2);
    return slice.length % 2 === 1 ? slice[mid]! : (slice[mid - 1]! + slice[mid]!) / 2;
  });
}

export interface Projection {
  fit: LineFit;
  /** The x the projected line is drawn to. */
  endX: number;
  /** The limit the trend is heading towards, where it is expected to be reached, and which limit it is. */
  crossing: { limit: "lower" | "upper"; value: number; x: number } | null;
}

/**
 * A guarded projection: nothing unless there are at least `minPoints` readings and the readings are not all at one x.
 * The line is extended by a quarter of the span already covered. A limit crossing is reported only when the trend
 * heads towards that limit, has not yet crossed it, and reaches it within a span equal to the data's own.
 */
export function project(points: XY[], minPoints: number, lower: number | null, upper: number | null): Projection | null {
  if (points.length < Math.max(2, minPoints)) return null;
  const fit = linearFit(points);
  if (!fit) return null;
  const xs = points.map((p) => p.x);
  const first = Math.min(...xs);
  const last = Math.max(...xs);
  const span = last - first;
  const lastValue = fit.slope * last + fit.intercept;

  let crossing: Projection["crossing"] = null;
  const candidates: Array<{ limit: "lower" | "upper"; value: number }> = [];
  if (lower !== null && fit.slope < 0 && lastValue > lower) candidates.push({ limit: "lower", value: lower });
  if (upper !== null && fit.slope > 0 && lastValue < upper) candidates.push({ limit: "upper", value: upper });
  for (const c of candidates) {
    const x = (c.value - fit.intercept) / fit.slope;
    if (x > last && x - last <= span && (crossing === null || x < crossing.x)) crossing = { ...c, x };
  }
  const endX = crossing ? Math.max(crossing.x, last + span * 0.25) : last + span * 0.25;
  return { fit, endX, crossing };
}
