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

import { afterEach, describe, expect, it } from "vitest";
import { ValidationError, levelAllows } from "../../src/core/index.js";
import { closeTestApps, testApp } from "../helpers.js";

afterEach(closeTestApps);

describe("agent token and access level", () => {
  it("has no token and reads only until one is issued", async () => {
    const app = await testApp();
    expect(await app.agent.status()).toEqual({ hasToken: false, level: "read_only", tokenCreatedAt: null });
    expect(await app.agent.authenticate("anything")).toBeNull();
  });

  it("issues a token that authenticates at read only", async () => {
    const app = await testApp();
    const { token } = await app.agent.issueToken();
    expect(token.startsWith("evl_")).toBe(true);
    expect(await app.agent.authenticate(token)).toBe("read_only");
    expect(await app.agent.authenticate(token + "x")).toBeNull();
    expect(await app.agent.authenticate("")).toBeNull();
    expect(await app.agent.authenticate(null)).toBeNull();

  });

  it("replacing the token stops the old one working and keeps the level", async () => {
    const app = await testApp();
    const first = await app.agent.issueToken();
    await app.agent.setLevel("write");
    const second = await app.agent.issueToken();
    expect(await app.agent.authenticate(first.token)).toBeNull();
    expect(await app.agent.authenticate(second.token)).toBe("write");
  });

  it("refuses a level it does not know, and a level before any token exists", async () => {
    const app = await testApp();
    await expect(app.agent.setLevel("full")).rejects.toThrow(ValidationError);
    await app.agent.issueToken();
    await expect(app.agent.setLevel("admin")).rejects.toThrow(/level must be one of/);
    expect((await app.agent.setLevel("full")).level).toBe("full");
  });

  it("orders the levels: read only < write < full", () => {
    expect(levelAllows("read_only", "write")).toBe(false);
    expect(levelAllows("write", "write")).toBe(true);
    expect(levelAllows("write", "full")).toBe(false);
    expect(levelAllows("full", "read_only")).toBe(true);
  });
});

describe("agent audit", () => {
  it("keeps the previous and new values and lists newest first, in pages", async () => {
    const app = await testApp();
    for (let i = 1; i <= 5; i++) {
      await app.agent.audit.record({ tool: "correct_charging_session", action: "correct", entityType: "charging_session", entityId: `s${i}`, vehicleId: "v1", previous: { cost: i }, next: { cost: i * 10 } });
    }
    const first = await app.agent.audit.list(2);
    expect(first.entries).toHaveLength(2);
    expect(first.nextCursor).toBeDefined();
    expect(first.entries[0]).toMatchObject({ tool: "correct_charging_session", previous: { cost: expect.any(Number) }, next: { cost: expect.any(Number) } });

    const second = await app.agent.audit.list(2, first.nextCursor);
    const third = await app.agent.audit.list(2, second.nextCursor);
    expect(third.nextCursor).toBeUndefined();
    const ids = [...first.entries, ...second.entries, ...third.entries].map((e) => e.entityId);
    expect(new Set(ids).size).toBe(5);
  });

  it("stores a creation with no previous value and a deletion with no new value", async () => {
    const app = await testApp();
    await app.agent.audit.record({ tool: "record_charging_session", action: "create", entityType: "charging_session", entityId: "a", vehicleId: null, previous: null, next: { x: 1 } });
    await app.agent.audit.record({ tool: "delete_charging_session", action: "delete", entityType: "charging_session", entityId: "a", vehicleId: null, previous: { x: 1 }, next: null });
    const { entries } = await app.agent.audit.list();
    expect(entries.find((e) => e.action === "create")).toMatchObject({ previous: null, next: { x: 1 } });
    expect(entries.find((e) => e.action === "delete")).toMatchObject({ previous: { x: 1 }, next: null });
  });
});
