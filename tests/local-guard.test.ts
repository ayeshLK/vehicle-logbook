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
import { isLocalRequest } from "../src/local-guard.js";

describe("isLocalRequest", () => {
  it("accepts this computer's own names, with or without a port and origin", () => {
    expect(isLocalRequest("127.0.0.1:3000", undefined)).toBe(true);
    expect(isLocalRequest("localhost:3000", "http://localhost:3000")).toBe(true);
    expect(isLocalRequest("[::1]:3000", "http://[::1]:3000")).toBe(true);
    expect(isLocalRequest("127.0.0.1", "http://127.0.0.1:5173")).toBe(true);
  });

  it("refuses a rebound hostname, a missing host and a foreign origin", () => {
    expect(isLocalRequest("evil.example:3000", undefined)).toBe(false);
    expect(isLocalRequest("127.0.0.1.evil.example", undefined)).toBe(false);
    expect(isLocalRequest(undefined, undefined)).toBe(false);
    expect(isLocalRequest("127.0.0.1:3000", "https://evil.example")).toBe(false);
    expect(isLocalRequest("127.0.0.1:3000", "null")).toBe(false);
    expect(isLocalRequest("127.0.0.1:3000", "not a url")).toBe(false);
  });
});
