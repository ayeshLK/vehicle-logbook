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
import { createMcpHandler } from "../../src/adapters/mcp/index.js";
import type { AccessLevel } from "../../src/core/index.js";
import { closeTestApps, registerVehicle, testApp } from "../helpers.js";

afterEach(closeTestApps);

let rpcId = 0;

async function setup(level: AccessLevel = "write") {
  const app = await testApp();
  const { token } = await app.agent.issueToken();
  if (level !== "read_only") await app.agent.setLevel(level);
  const handler = createMcpHandler(app);

  async function rpc(method: string, params: unknown, auth: string | null = token) {
    const response = await handler(
      new Request("http://127.0.0.1/mcp", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...(auth ? { authorization: `Bearer ${auth}` } : {}) },
        body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }),
      }),
    );
    return { status: response.status, body: (await response.json()) as Record<string, any> };
  }

  /** Calls a tool and returns its parsed JSON text, with whether it was flagged an error. */
  async function tool(name: string, args: Record<string, unknown> = {}, auth: string | null = token) {
    const { status, body } = await rpc("tools/call", { name, arguments: args }, auth);
    if (status !== 200) return { status, isError: true, data: body as Record<string, any> };
    const result = body["result"];
    const raw = result.content[0].text as string;
    // Input the SDK itself rejects (wrong type, over a maximum) comes back as plain text, not our JSON.
    let data: Record<string, any>;
    try {
      data = JSON.parse(raw) as Record<string, any>;
    } catch {
      data = { error: raw };
    }
    return { status, isError: result.isError === true, data };
  }

  return { app, token, rpc, tool };
}

describe("authentication", () => {
  it("refuses a call with no token, a wrong token, and after the token is replaced", async () => {
    const { app, token, rpc } = await setup();
    expect((await rpc("tools/list", {}, null)).status).toBe(401);
    expect((await rpc("tools/list", {}, "evl_wrong")).status).toBe(401);
    expect((await rpc("tools/list", {}, token)).status).toBe(200);
    await app.agent.issueToken();
    expect((await rpc("tools/list", {}, token)).status).toBe(401);
  });

  it("refuses everything when no token has ever been issued", async () => {
    const app = await testApp();
    const handler = createMcpHandler(app);
    const response = await handler(new Request("http://127.0.0.1/mcp", { method: "POST", headers: { authorization: "Bearer evl_x", "content-type": "application/json" }, body: "{}" }));
    expect(response.status).toBe(401);
  });
});

describe("tools exposed", () => {
  it("offers domain tools only, with no generic table access", async () => {
    const { rpc } = await setup();
    const names = ((await rpc("tools/list", {})).body["result"].tools as Array<{ name: string }>).map((t) => t.name);
    expect(names).toEqual(expect.arrayContaining(["list_vehicles", "what_is_due", "lookup_names", "record_weekly_check", "record_charging_session", "record_service_record"]));
    expect(names.filter((n) => /sql|query|table|execute|raw/i.test(n))).toEqual([]);
  });
});

describe("access levels", () => {
  const charge = { startedAt: "2026-03-01T18:00:00Z", durationMinutes: 60, chargerEnergyKwh: 20, batteryEnergyKwh: 18, odometer: 1000, category: "home", chargingType: "AC" };

  it("is read only by default: reads work and every write is refused", async () => {
    const { app, tool } = await setup("read_only");
    await registerVehicle(app);
    expect((await tool("list_vehicles")).isError).toBe(false);
    const refused = await tool("record_charging_session", charge);
    expect(refused.isError).toBe(true);
    expect(refused.data["error"]).toMatch(/Read only/);
    expect(refused.data).toMatchObject({ currentLevel: "read_only", requiredLevel: "write" });
    expect(await app.charging.list((await app.vehicles.list())[0]!.id)).toHaveLength(0);
  });

  it("applies a level change on the very next call", async () => {
    const { app, tool } = await setup("read_only");
    await registerVehicle(app);
    expect((await tool("record_charging_session", charge)).isError).toBe(true);
    await app.agent.setLevel("write");
    expect((await tool("record_charging_session", charge)).data["status"]).toBe("stored");
  });
});

describe("recording with the same rules as the web app", () => {
  it("records a charge, audits it, and shows it in recent records", async () => {
    const { app, tool } = await setup();
    const v = await registerVehicle(app);
    const stored = await tool("record_charging_session", { startedAt: "2026-03-01T18:00:00Z", durationMinutes: 60, chargerEnergyKwh: 20, batteryEnergyKwh: 18, odometer: 1000, category: "home", chargingType: "AC", sourceName: "Home wallbox", cost: { amount: 600, currency: "LKR" } });
    expect(stored.data).toMatchObject({ status: "stored", stored: true, record: { chargerEnergyWh: 20000, batteryEnergyWh: 18000, sourceName: "Home wallbox" } });

    expect(await app.charging.list(v.id)).toHaveLength(1);
    const audit = (await app.agent.audit.list()).entries;
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ tool: "record_charging_session", action: "create", entityType: "charging_session", vehicleId: v.id, previous: null });
  });

  it("fails an invalid value with the same problem the web app reports", async () => {
    const { app, tool } = await setup();
    await registerVehicle(app);
    const bad = await tool("record_weekly_check", { odometer: 1000, socPercent: 110 });
    expect(bad.isError).toBe(true);
    expect(bad.data["problems"]).toEqual(expect.arrayContaining([expect.objectContaining({ field: "socPercent" })]));
    expect((await app.agent.audit.list()).entries).toHaveLength(0);
  });

  it("stores nothing on a warning, and stores on an explicit identical repeat", async () => {
    const { app, tool } = await setup();
    const v = await registerVehicle(app);
    await tool("record_weekly_check", { recordedAt: "2026-03-01T08:00:00Z", odometer: 20000 });

    const backwards = { recordedAt: "2026-03-08T08:00:00Z", odometer: 15000 };
    const warned = await tool("record_weekly_check", backwards);
    expect(warned.data).toMatchObject({ status: "needs_confirmation", stored: false });
    expect(warned.data["warnings"].length).toBeGreaterThan(0);
    expect(await app.odometer.history(v.id)).toHaveLength(1);

    const confirmed = await tool("record_weekly_check", { ...backwards, confirm: true });
    expect(confirmed.data).toMatchObject({ status: "stored", confirmedWarnings: expect.any(Array) });
    expect(confirmed.data["confirmedWarnings"].length).toBeGreaterThan(0);
    expect(await app.odometer.history(v.id)).toHaveLength(2);
  });

  it("re-validates a changed payload on confirm, and may warn again", async () => {
    const { app, tool } = await setup();
    const v = await registerVehicle(app);
    await tool("record_weekly_check", { recordedAt: "2026-03-01T08:00:00Z", odometer: 20000 });
    await tool("record_weekly_check", { recordedAt: "2026-03-08T08:00:00Z", odometer: 15000 });
    const changed = await tool("record_weekly_check", { recordedAt: "2026-03-08T08:00:00Z", odometer: 14000, confirm: true });
    // Confirmation applies to the call as made: it is stored, and its own warnings are the ones confirmed.
    expect(changed.data["status"]).toBe("stored");
    expect(await app.odometer.history(v.id)).toHaveLength(2);
    const sync = await tool("record_weekly_check", { recordedAt: "2026-03-09T08:00:00Z", odometer: 900000 });
    expect(sync.data["status"]).toBe("needs_confirmation");
  });

  it("previews an inferred record without storing, then stores it when confirmed", async () => {
    const { app, tool } = await setup();
    const v = await registerVehicle(app);
    const args = { recordedAt: "2026-03-01T08:00:00Z", odometer: 1000, socPercent: 70 };
    const preview = await tool("record_weekly_check", { ...args, inferred: true });
    expect(preview.data).toMatchObject({ status: "preview", stored: false, wouldStore: args });
    expect(await app.odometer.history(v.id)).toHaveLength(0);
    expect((await tool("record_weekly_check", { ...args, inferred: true, confirm: true })).data["status"]).toBe("stored");
    expect(await app.odometer.history(v.id)).toHaveLength(1);
  });

  it("records a service visit with next-due values and key/values, and what_is_due reports it", async () => {
    const { app, tool } = await setup();
    await registerVehicle(app);
    const stored = await tool("record_service_record", {
      date: "2026-03-12", odometer: 10000, provider: "BYD Colombo",
      workTypes: ["service", { name: "wheel alignment", nextDueOdometer: 10500 }],
      keyValues: [{ key: "12V battery voltage", value: "12.6", unit: "V" }, { key: "front left camber", value: "-0.6", unit: "deg", group: "wheel alignment", phase: "after" }],
    });
    expect(stored.data["status"]).toBe("stored");
    const due = await tool("what_is_due");
    expect(due.data["items"]).toEqual(expect.arrayContaining([expect.objectContaining({ workTypeName: "wheel alignment", status: expect.any(String), decidedBy: "distance" })]));
    expect(due.data["latestOdometer"]).toMatchObject({ value: 10000 });
  });

  it("asks which vehicle when there are several and none is named, and accepts a name", async () => {
    const { app, tool } = await setup();
    await registerVehicle(app, { name: "Family EV" });
    await registerVehicle(app, { name: "City runabout" });
    const ambiguous = await tool("what_is_due");
    expect(ambiguous.isError).toBe(true);
    expect(ambiguous.data["problems"][0].message).toMatch(/Family EV, City runabout|City runabout, Family EV/);
    expect((await tool("what_is_due", { vehicle: "city runabout" })).isError).toBe(false);
    expect((await tool("what_is_due", { vehicle: "Nope" })).isError).toBe(true);
  });
});

describe("name lookup", () => {
  it("returns existing matches so spellings are reused", async () => {
    const { app, tool } = await setup();
    await registerVehicle(app);
    await tool("record_service_record", { date: "2026-03-12", odometer: 10000, provider: "BYD Colombo", workTypes: ["service"], keyValues: [{ key: "tread front left", value: "5.2", unit: "mm" }] });
    await tool("record_charging_session", { startedAt: "2026-03-13T18:00:00Z", durationMinutes: 60, chargerEnergyKwh: 20, batteryEnergyKwh: 18, odometer: 10100, category: "public", chargingType: "DC", sourceName: "Network X" });

    expect((await tool("lookup_names", { kind: "keys", query: "tread" })).data["matches"]).toEqual(["tread front left"]);
    expect((await tool("lookup_names", { kind: "providers", query: "byd" })).data["matches"]).toEqual(["BYD Colombo"]);
    expect((await tool("lookup_names", { kind: "charging_sources", query: "net" })).data["matches"][0]).toMatchObject({ name: "Network X", category: "public" });
    expect((await tool("lookup_names", { kind: "work_types", query: "wheel" })).data["matches"]).toEqual(["wheel alignment"]);
    expect((await tool("lookup_names", { kind: "metrics", query: "12v" })).data["matches"][0]).toMatchObject({ name: "12V battery voltage", unit: "V" });
    expect((await tool("lookup_names", { kind: "keys", query: "zzz" })).data["matches"]).toEqual([]);
  });
});

const charge = (over: Record<string, unknown> = {}) => ({
  startedAt: "2026-03-01T18:00:00Z", durationMinutes: 60, chargerEnergyKwh: 20, batteryEnergyKwh: 18, odometer: 1000, category: "home", chargingType: "AC", sourceName: "Home wallbox", ...over,
});

describe("corrections need confirmation and are audited with the previous value", () => {
  it("shows what would change first, changes nothing, then applies on confirm", async () => {
    const { app, tool } = await setup("write");
    const v = await registerVehicle(app);
    const stored = await tool("record_charging_session", charge({ cost: { amount: 600, currency: "LKR" } }));
    const sessionId = stored.data["record"].id;

    const first = await tool("correct_charging_session", { sessionId, changes: { cost: { amount: 650, currency: "LKR" }, sourceName: "Garage socket" } });
    expect(first.data).toMatchObject({ status: "needs_confirmation", kind: "correction", changed: false, current: { costMinor: 60000, sourceName: "Home wallbox" } });
    expect((await app.charging.get(sessionId)).costMinor).toBe(60000);

    const done = await tool("correct_charging_session", { sessionId, changes: { cost: { amount: 650, currency: "LKR" }, sourceName: "Garage socket" }, confirm: true });
    expect(done.data).toMatchObject({ status: "corrected", changed: true, previous: { costMinor: 60000 }, record: { costMinor: 65000, sourceName: "Garage socket" } });

    const entries = (await app.agent.audit.list()).entries;
    const correctionEntry = entries.find((e) => e.action === "correct")!;
    expect(correctionEntry).toMatchObject({ tool: "correct_charging_session", entityId: sessionId, vehicleId: v.id, previous: { costMinor: 60000, sourceName: "Home wallbox" }, next: { costMinor: 65000, sourceName: "Garage socket" } });
  });

  it("validates a correction before asking the owner, and refuses an empty one", async () => {
    const { app, tool } = await setup("write");
    await registerVehicle(app);
    const sessionId = (await tool("record_charging_session", charge())).data["record"].id;
    const bad = await tool("correct_charging_session", { sessionId, changes: { startSocPercent: 120 } });
    expect(bad.isError).toBe(true);
    expect(bad.data["problems"][0].field).toBe("startSocPercent");
    expect((await tool("correct_charging_session", { sessionId, changes: {} })).isError).toBe(true);
    expect((await tool("correct_charging_session", { sessionId: "nope", changes: { durationMinutes: 5 } })).isError).toBe(true);
  });

  it("holds warnings raised by a confirmed correction until they are accepted too", async () => {
    const { app, tool } = await setup("write");
    await registerVehicle(app);
    const sessionId = (await tool("record_charging_session", charge())).data["record"].id;
    const changes = { batteryEnergyKwh: 30 }; // more into the battery than out of the charger
    const held = await tool("correct_charging_session", { sessionId, changes, confirm: true });
    expect(held.data).toMatchObject({ status: "needs_confirmation", kind: "warnings", changed: false });
    expect((await app.charging.get(sessionId)).batteryEnergyWh).toBe(18000);
    const applied = await tool("correct_charging_session", { sessionId, changes, confirm: true, acceptWarnings: true });
    expect(applied.data["status"]).toBe("corrected");
    expect((await app.charging.get(sessionId)).batteryEnergyWh).toBe(30000);
  });

  it("corrects a service record and a weekly-check reading", async () => {
    const { app, tool } = await setup("write");
    const v = await registerVehicle(app);
    const recordId = (await tool("record_service_record", { date: "2026-03-12", odometer: 10000, provider: "BYD Colombo", workTypes: ["service"] })).data["record"].id;
    await tool("correct_service_record", { recordId, changes: { provider: "BYD Rajagiriya", notes: "Wiper blades" }, confirm: true });
    expect(await app.serviceRecords.get(recordId)).toMatchObject({ provider: "BYD Rajagiriya", notes: "Wiper blades" });

    await tool("record_weekly_check", { recordedAt: "2026-03-20T08:00:00Z", odometer: 10300, socPercent: 60 });
    const reading = (await app.odometer.history(v.id)).find((r) => r.origin === "manual")!;
    await tool("correct_odometer_reading", { readingId: reading.id, changes: { socPercent: 65 }, confirm: true });
    expect((await app.odometer.get(reading.id)).socPercent).toBe(65);
    const owned = (await app.odometer.history(v.id)).find((r) => r.origin === "service")!;
    expect((await tool("correct_odometer_reading", { readingId: owned.id, changes: { value: 1 }, confirm: true })).isError).toBe(true);
  });

  it("is refused at read only, and allowed at write", async () => {
    const { app, tool } = await setup("write");
    await registerVehicle(app);
    const sessionId = (await tool("record_charging_session", charge())).data["record"].id;
    await app.agent.setLevel("read_only");
    expect((await tool("correct_charging_session", { sessionId, changes: { durationMinutes: 30 }, confirm: true })).isError).toBe(true);
    expect((await app.charging.get(sessionId)).durationMinutes).toBe(60);
  });
});

describe("deletions need full access and explicit confirmation", () => {
  it("is refused at write-without-delete while recording continues to work", async () => {
    const { app, tool } = await setup("write");
    await registerVehicle(app);
    const sessionId = (await tool("record_charging_session", charge())).data["record"].id;
    const refused = await tool("delete_charging_session", { sessionId, confirm: true });
    expect(refused.isError).toBe(true);
    expect(refused.data).toMatchObject({ currentLevel: "write", requiredLevel: "full" });
    await app.charging.get(sessionId);
    expect((await tool("record_weekly_check", { recordedAt: "2026-03-05T08:00:00Z", odometer: 1100 })).data["status"]).toBe("stored");
  });

  it("returns what would be removed, deletes only on confirm, and audits it", async () => {
    const { app, tool } = await setup("full");
    const v = await registerVehicle(app);
    const sessionId = (await tool("record_charging_session", charge())).data["record"].id;

    const first = await tool("delete_charging_session", { sessionId });
    expect(first.data).toMatchObject({ status: "needs_confirmation", kind: "deletion", deleted: false, wouldDelete: { id: sessionId, chargerEnergyWh: 20000 } });
    expect(await app.charging.list(v.id)).toHaveLength(1);

    expect((await tool("delete_charging_session", { sessionId, confirm: true })).data).toMatchObject({ status: "deleted", deleted: true });
    expect(await app.charging.list(v.id)).toHaveLength(0);
    expect((await app.agent.audit.list()).entries.find((e) => e.action === "delete")).toMatchObject({ entityId: sessionId, previous: { id: sessionId }, next: null });
  });

  it("asks what to do with a record's documents before deleting it", async () => {
    const { app, tool } = await setup("full");
    await registerVehicle(app);
    const recordId = (await tool("record_service_record", { date: "2026-03-12", odometer: 10000, provider: "BYD Colombo", workTypes: ["service"] })).data["record"].id;
    const pdf = Buffer.from("%PDF-1.4\nreport\n%%EOF").toString("base64");
    await tool("attach_file_to_service_record", { recordId, fileName: "job.pdf", mediaType: "application/pdf", contentBase64: pdf });

    const first = await tool("delete_service_record", { recordId });
    expect(first.data).toMatchObject({ attachmentChoiceNeeded: true, deleted: false });
    const noChoice = await tool("delete_service_record", { recordId, confirm: true });
    expect(noChoice.isError).toBe(true);
    expect((await app.serviceRecords.get(recordId)).id).toBe(recordId);

    expect((await tool("delete_service_record", { recordId, attachments: "delete", confirm: true })).data["status"]).toBe("deleted");
    await expect(app.serviceRecords.get(recordId)).rejects.toThrow();
  });

  it("deletes a manual reading only, after confirmation", async () => {
    const { app, tool } = await setup("full");
    const v = await registerVehicle(app);
    await tool("record_weekly_check", { recordedAt: "2026-03-20T08:00:00Z", odometer: 500 });
    const reading = (await app.odometer.history(v.id))[0]!;
    expect((await tool("delete_odometer_reading", { readingId: reading.id })).data["deleted"]).toBe(false);
    expect(await app.odometer.history(v.id)).toHaveLength(1);
    expect((await tool("delete_odometer_reading", { readingId: reading.id, confirm: true })).data["status"]).toBe("deleted");
    expect(await app.odometer.history(v.id)).toHaveLength(0);
  });
});

describe("attaching a file", () => {
  const pdf = Buffer.from("%PDF-1.4\ngarage report\n%%EOF");

  it("stores the file unchanged, links it and audits it without the file's bytes", async () => {
    const { app, tool } = await setup("write");
    await registerVehicle(app);
    const recordId = (await tool("record_service_record", { date: "2026-03-12", odometer: 10000, provider: "BYD Colombo", workTypes: ["service"] })).data["record"].id;
    const result = await tool("attach_file_to_service_record", { recordId, fileName: "report.pdf", mediaType: "application/pdf", contentBase64: pdf.toString("base64") });
    expect(result.data).toMatchObject({ status: "attached", attachment: { fileName: "report.pdf", sizeBytes: pdf.length, serviceRecordId: recordId } });

    const stored = await app.serviceRecords.attachments.read(result.data["attachment"].id);
    expect(Buffer.from(stored.bytes).equals(pdf)).toBe(true);
    const entry = (await app.agent.audit.list()).entries.find((e) => e.action === "attach")!;
    expect(entry.next).toMatchObject({ fileName: "report.pdf" });
    expect(JSON.stringify(entry.next)).not.toContain(pdf.toString("base64"));
  });

  it("refuses an unsupported or mislabelled file, bad base64, an unknown record, and read only", async () => {
    const { app, tool } = await setup("write");
    await registerVehicle(app);
    const recordId = (await tool("record_service_record", { date: "2026-03-12", odometer: 10000, provider: "BYD Colombo", workTypes: ["service"] })).data["record"].id;
    const text = await tool("attach_file_to_service_record", { recordId, fileName: "notes.txt", mediaType: "text/plain", contentBase64: Buffer.from("hello").toString("base64") });
    expect(text.isError).toBe(true);
    expect(text.data["problems"][0].message).toMatch(/unsupported file type/);
    expect((await tool("attach_file_to_service_record", { recordId, fileName: "x.pdf", mediaType: "application/pdf", contentBase64: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString("base64") })).isError).toBe(true);
    expect((await tool("attach_file_to_service_record", { recordId, fileName: "x.pdf", mediaType: "application/pdf", contentBase64: "***not base64***" })).isError).toBe(true);
    expect((await tool("attach_file_to_service_record", { recordId: "nope", fileName: "x.pdf", mediaType: "application/pdf", contentBase64: pdf.toString("base64") })).isError).toBe(true);
    await app.agent.setLevel("read_only");
    expect((await tool("attach_file_to_service_record", { recordId, fileName: "x.pdf", mediaType: "application/pdf", contentBase64: pdf.toString("base64") })).isError).toBe(true);
    expect(await app.serviceRecords.attachments.list(recordId)).toHaveLength(0);
  });
});

describe("query tools", () => {
  async function seeded() {
    const ctx = await setup("write");
    const v = await registerVehicle(ctx.app);
    for (let i = 0; i < 5; i++) {
      await ctx.tool("record_charging_session", charge({ startedAt: `2026-03-0${i + 1}T18:00:00Z`, odometer: 1000 + i * 200, startSocPercent: 30, endSocPercent: 80, cost: { amount: 600, currency: "LKR" } }));
      await ctx.tool("record_weekly_check", { recordedAt: `2026-03-0${i + 1}T08:00:00Z`, odometer: 990 + i * 200, socPercent: 50, voltage12V: 12.6 - i * 0.05, twelveVoltRestState: "at_rest" });
    }
    return { ...ctx, v };
  }

  it("returns charging sessions newest first in kWh, in bounded pages that can be continued", async () => {
    const { tool } = await seeded();
    const first = await tool("list_charging_sessions", { limit: 2 });
    expect(first.data).toMatchObject({ total: 5, returned: 2, more: true });
    expect(first.data["sessions"][0]).toMatchObject({ chargerEnergyKwh: 20, batteryEnergyKwh: 18, cost: { amount: 600, currency: "LKR" } });
    expect(first.data["sessions"][0].startedAt > first.data["sessions"][1].startedAt).toBe(true);

    const second = await tool("list_charging_sessions", { limit: 2, cursor: first.data["nextCursor"] });
    const third = await tool("list_charging_sessions", { limit: 2, cursor: second.data["nextCursor"] });
    expect(third.data).toMatchObject({ returned: 1, more: false });
    expect(third.data["nextCursor"]).toBeUndefined();
    const ids = [...first.data["sessions"], ...second.data["sessions"], ...third.data["sessions"]].map((s: { id: string }) => s.id);
    expect(new Set(ids).size).toBe(5);
    expect((await tool("list_charging_sessions", { limit: 500 })).isError).toBe(true); // above the maximum page
  });

  it("lists service records and odometer readings with the ids the change tools take", async () => {
    const { tool } = await seeded();
    await tool("record_service_record", { date: "2026-03-12", odometer: 5000, provider: "BYD Colombo", workTypes: [{ name: "service", nextDueOdometer: 15000 }], cost: { amount: 0, currency: "LKR" }, keyValues: [{ key: "12V battery voltage", value: "12.5", unit: "V" }] });
    const records = await tool("list_service_records");
    expect(records.data["records"][0]).toMatchObject({ provider: "BYD Colombo", cost: { amount: 0, currency: "LKR" }, workTypes: [{ name: "service", nextDueOdometer: 15000 }], details: [{ key: "12V battery voltage", value: "12.5", unit: "V" }] });
    const readings = await tool("list_odometer_readings", { limit: 3 });
    expect(readings.data).toMatchObject({ returned: 3, more: true });
    expect(readings.data["readings"][0]).toMatchObject({ id: expect.any(String), origin: expect.any(String) });
    expect(readings.data).toHaveProperty("latestBatteryLevel");
  });

  it("returns the newest battery level, from the end of a charge when that is newer than the last check", async () => {
    const { tool, app } = await setup("write");
    await registerVehicle(app, { ratedCapacityKwh: 60.5 });
    await tool("record_weekly_check", { recordedAt: "2026-03-01T08:00:00Z", odometer: 1000, socPercent: 56 });
    expect((await tool("list_odometer_readings")).data["latestBatteryLevel"]).toMatchObject({ percent: 56, source: "reading" });
    await tool("record_charging_session", charge({ startedAt: "2026-03-02T18:00:00Z", odometer: 1100, startSocPercent: 30, endSocPercent: 80, durationMinutes: 90 }));
    expect((await tool("list_odometer_readings")).data["latestBatteryLevel"]).toEqual({ percent: 80, at: "2026-03-02T19:30:00.000Z", source: "charging_session" });
  });

  it("returns a metric's trend with unit, limits and sources", async () => {
    const { tool } = await seeded();
    const trend = await tool("metric_trend", { metric: "12V battery voltage" });
    expect(trend.data).toMatchObject({ metric: "12V battery voltage", unit: "V", computedBySystem: false, total: 5 });
    expect(trend.data["points"][0]).toMatchObject({ source: "own check", restState: "at_rest" });
    expect(trend.data["points"][0].observedAt < trend.data["points"][4].observedAt).toBe(true);
    const ranged = await tool("metric_trend", { metric: "12V battery voltage", from: "2026-03-03", to: "2026-03-04" });
    expect(ranged.data["total"]).toBe(2);
    expect((await tool("metric_trend", { metric: "nonsense" })).isError).toBe(true);
  });

  it("states the energy basis, correction and omissions with efficiency", async () => {
    const { tool } = await seeded();
    const result = await tool("energy_efficiency", { limit: 3 });
    expect(result.data).toMatchObject({ unitOfResult: "kWh per 100 km", omissions: { windowsReturned: expect.any(Number), why: expect.stringContaining("merged") } });
    expect(result.data["capacityUsedForCorrection"]).toBeDefined();
    if (result.data["windows"].length > 0) {
      expect(result.data["windows"][0]).toMatchObject({ batterySidePer100: expect.any(Number), correction: expect.stringMatching(/corrected|uncorrected/) });
      expect(result.data["windows"][0]).toHaveProperty("chargerSideBasis");
      expect(result.data["windows"][0]).toHaveProperty("uncorrectedReason");
    }
    expect(result.data["returned"]).toBeLessThanOrEqual(3);
  });

  it("reports charging costs per currency, and capacity as an estimate not a health figure", async () => {
    const { tool } = await seeded();
    const costs = await tool("charging_costs", { from: "2026-03-01", to: "2026-03-31" });
    expect(costs.data).toMatchObject({ sessions: 5, sessionsWithCost: 5, sessionsWithoutCost: 0 });
    expect(costs.data["byCurrency"][0]).toMatchObject({ currency: "LKR" });
    const capacity = await tool("battery_capacity");
    expect(capacity.data["kind"]).toMatch(/not a health reading/);
  });

  it("works at read only", async () => {
    const { app, tool } = await seeded();
    await app.agent.setLevel("read_only");
    expect((await tool("list_charging_sessions")).isError).toBe(false);
    expect((await tool("energy_efficiency")).isError).toBe(false);
  });
});

describe("charges from battery levels only", () => {
  it("records a charge from the charger energy and battery levels, and the agent is told how the battery energy was known", async () => {
    const { app, tool } = await setup("write");
    const v = await registerVehicle(app, { ratedCapacityKwh: 60.5 });
    const stored = await tool("record_charging_session", {
      startedAt: "2026-03-01T18:00:00Z", durationMinutes: 90, chargerEnergyKwh: 30, odometer: 1000,
      category: "home", chargingType: "AC", startSocPercent: 30, endSocPercent: 80,
    });
    expect(stored.data).toMatchObject({ status: "stored", record: { batteryEnergyWh: 30250, batteryEnergyBasis: "from_battery_level" } });
    const listed = await tool("list_charging_sessions");
    expect(listed.data["sessions"][0]).toMatchObject({ batteryEnergyKwh: 30.25, batteryEnergyBasis: expect.stringMatching(/worked out/) });
    expect(await app.charging.list(v.id)).toHaveLength(1);
  });

  it("refuses a charge with neither the battery energy nor the battery levels, naming what is missing", async () => {
    const { app, tool } = await setup("write");
    await registerVehicle(app, { ratedCapacityKwh: 60.5 });
    const refused = await tool("record_charging_session", { startedAt: "2026-03-01T18:00:00Z", durationMinutes: 90, chargerEnergyKwh: 30, odometer: 1000, category: "home", chargingType: "AC" });
    expect(refused.isError).toBe(true);
    expect(refused.data["problems"].map((p: { field: string }) => p.field)).toEqual(["startSocPercent", "endSocPercent"]);
  });

  it("can switch a corrected charge back to worked-out energy with null", async () => {
    const { app, tool } = await setup("write");
    await registerVehicle(app, { ratedCapacityKwh: 60.5 });
    const id = (await tool("record_charging_session", { startedAt: "2026-03-01T18:00:00Z", durationMinutes: 90, chargerEnergyKwh: 30, batteryEnergyKwh: 26, odometer: 1000, category: "home", chargingType: "AC", startSocPercent: 30, endSocPercent: 80 })).data["record"].id;
    const result = await tool("correct_charging_session", { sessionId: id, changes: { batteryEnergyKwh: null }, confirm: true });
    expect(result.data).toMatchObject({ status: "corrected", record: { batteryEnergyBasis: "from_battery_level", batteryEnergyWh: 30250 } });
  });
});
