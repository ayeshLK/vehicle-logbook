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
import { createRequestGuard, isLocalRequest, parseAllowedHosts, exposureProblem, isLoopbackAddress } from "../src/local-guard.js";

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

describe("the allow-list", () => {
  it("answers to the extra hosts it is given, with or without a port, and only to those", () => {
    const guard = createRequestGuard(["logbook.home", "192.168.1.20", "[fd00::5]"]);
    expect(guard("logbook.home:3000", undefined)).toBe(true);
    expect(guard("LOGBOOK.home", "http://logbook.home:3000")).toBe(true);
    expect(guard("192.168.1.20:8080", "http://192.168.1.20:8080")).toBe(true);
    expect(guard("[fd00::5]:3000", undefined)).toBe(true);
    expect(guard("127.0.0.1:3000", undefined)).toBe(true); // the computer's own names always work
    expect(guard("other.home:3000", undefined)).toBe(false);
    expect(guard("logbook.home.evil.example", undefined)).toBe(false);
    expect(guard("logbook.home:3000", "https://evil.example")).toBe(false); // a page from elsewhere is still refused
    expect(isLocalRequest("logbook.home:3000", undefined)).toBe(false); // the default guard is unchanged
  });

  it("reads a comma-separated setting, ignoring blanks, and rejects wildcards, ports, schemes and paths", () => {
    expect(parseAllowedHosts(undefined)).toEqual([]);
    expect(parseAllowedHosts(" logbook.home , 192.168.1.20 ,, [fd00::5] ")).toEqual(["logbook.home", "192.168.1.20", "[fd00::5]"]);
    expect(() => parseAllowedHosts("*.home")).toThrow(/wildcards are not supported/);
    expect(() => parseAllowedHosts("logbook.home:3000")).toThrow(/not a host name/);
    expect(() => parseAllowedHosts("http://logbook.home")).toThrow(/not a host name/);
    expect(() => parseAllowedHosts("logbook.home/x")).toThrow(/not a host name/);
  });
});

describe("sign-in follows exposure", () => {
  const base = { allowedHosts: ["logbook.home.arpa"], signInOn: false, reachableOn: "127.0.0.1", override: false };

  it("recognises addresses only this computer can reach", () => {
    for (const a of ["127.0.0.1", "127.0.0.2", "localhost", "::1", "[::1]", " LOCALHOST "]) expect(isLoopbackAddress(a), a).toBe(true);
    for (const a of ["0.0.0.0", "::", "192.168.1.20", "", undefined, "10.0.0.5", "127.0.0"]) expect(isLoopbackAddress(a), String(a)).toBe(false);
  });

  it("lets extra names start without a password while only this computer can reach it (the default first run)", () => {
    expect(exposureProblem(base)).toBeNull();
    expect(exposureProblem({ ...base, reachableOn: "localhost" })).toBeNull();
  });

  it("refuses extra names without a password once the logbook is open to a network, saying why and what to do", () => {
    for (const reachableOn of ["0.0.0.0", "192.168.1.20", "::", ""]) {
      const message = exposureProblem({ ...base, reachableOn });
      expect(message, reachableOn).toContain("open to the network");
      expect(message).toContain("logbook.home.arpa");
      expect(message).toContain("LOGBOOK_PASSWORD");
    }
  });

  it("starts when open to a network with a password", () => {
    expect(exposureProblem({ ...base, reachableOn: "0.0.0.0", signInOn: true })).toBeNull();
  });

  it("starts when the owner explicitly accepts the risk", () => {
    expect(exposureProblem({ ...base, reachableOn: "0.0.0.0", override: true })).toBeNull();
  });

  it("has nothing to say when no extra names are allowed", () => {
    expect(exposureProblem({ ...base, allowedHosts: [], reachableOn: "0.0.0.0" })).toBeNull();
  });
});
