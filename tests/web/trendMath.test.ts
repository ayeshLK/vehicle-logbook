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

import { describe, expect, it } from "vitest";
import { linearFit, project, rollingMedian } from "../../web/src/trendMath.js";

const line = (n: number, slope: number, intercept: number) => Array.from({ length: n }, (_, i) => ({ x: i * 10, y: slope * i * 10 + intercept }));

describe("linearFit", () => {
  it("recovers an exact line", () => {
    const fit = linearFit(line(5, -0.002, 12.8))!;
    expect(fit.slope).toBeCloseTo(-0.002);
    expect(fit.intercept).toBeCloseTo(12.8);
    expect(fit.r2).toBeCloseTo(1);
  });

  it("cannot fit fewer than two points or points at one x", () => {
    expect(linearFit([{ x: 1, y: 1 }])).toBeNull();
    expect(linearFit([{ x: 1, y: 1 }, { x: 1, y: 2 }])).toBeNull();
  });

  it("reports a poor fit for scattered values", () => {
    const fit = linearFit([{ x: 0, y: 1 }, { x: 1, y: 5 }, { x: 2, y: 1 }, { x: 3, y: 5 }, { x: 4, y: 1 }])!;
    expect(fit.r2).toBeLessThan(0.1);
  });
});

describe("rollingMedian", () => {
  it("ignores a single spike and keeps the length", () => {
    const out = rollingMedian([10, 10, 50, 10, 10], 3);
    expect(out).toEqual([10, 10, 10, 10, 10]);
  });

  it("shrinks the window at the ends and averages an even-sized one", () => {
    expect(rollingMedian([1, 3], 5)).toEqual([2, 2]);
    expect(rollingMedian([4])).toEqual([4]);
  });
});

describe("project", () => {
  it("gives nothing below the minimum number of points", () => {
    expect(project(line(3, -1, 100), 4, null, null)).toBeNull();
    expect(project(line(4, -1, 100), 4, null, null)).not.toBeNull();
  });

  it("extends the line by a quarter of the span", () => {
    const p = project(line(5, 1, 0), 4, null, null)!;
    expect(p.endX).toBeCloseTo(40 + 10);
    expect(p.crossing).toBeNull();
  });

  it("reports when a falling trend reaches the lower limit", () => {
    // 12.8 falling 0.002 per x: reaches 12.2 at x = 300, past the last point at 40 but within one span? span is 40, so no
    expect(project(line(5, -0.002, 12.8), 4, 12.2, null)!.crossing).toBeNull();
    // 12.8 falling 0.02 per x reaches 12.4 at x = 20? already crossed at the last point (x=40 gives 12.0): no crossing ahead
    expect(project(line(5, -0.02, 12.8), 4, 12.4, null)!.crossing).toBeNull();
    // falling 0.02 per x from 14: last value 13.2, reaches 12.8 at x = 60, within one span (40) of the last point
    const p = project(line(5, -0.02, 14), 4, 12.8, null)!;
    expect(p.crossing).toMatchObject({ limit: "lower", value: 12.8 });
    expect(p.crossing!.x).toBeCloseTo(60);
    expect(p.endX).toBeCloseTo(60);
  });

  it("reports an upper limit for a rising trend and ignores a limit the trend is moving away from", () => {
    expect(project(line(5, 0.02, 1), 4, null, 2)!.crossing).toMatchObject({ limit: "upper" });
    expect(project(line(5, 0.02, 1), 4, 0, null)!.crossing).toBeNull();
  });

  it("does not project when every reading is at one position", () => {
    expect(project([{ x: 5, y: 1 }, { x: 5, y: 2 }, { x: 5, y: 3 }, { x: 5, y: 2 }], 4, null, null)).toBeNull();
  });
});
