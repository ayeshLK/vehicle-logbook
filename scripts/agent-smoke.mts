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

// Walks through an agent session against a running app, using the official MCP client library.
// The Docker deployment serves the agent endpoint over TLS only, and a client verifies the certificate. Unless this computer already
// trusts the deployment's root certificate, give Node the exported root file:
//   NODE_EXTRA_CA_CERTS=./logbook-root.crt AGENT_TOKEN=... npm run smoke:agent
// (AGENT_URL defaults to https://localhost:8443/mcp; set it for another address, such as http://127.0.0.1:3000/mcp for a development run.)
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const url = process.env["AGENT_URL"] ?? "https://localhost:8443/mcp";
const token = process.env["AGENT_TOKEN"];
if (!token) {
  console.error("Set AGENT_TOKEN to the token from the Agent screen.");
  process.exit(1);
}

const client = new Client({ name: "smoke-test", version: "0.0.0" });
try {
  await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { authorization: `Bearer ${token}` } } }));
} catch (error) {
  const code = String((error as { cause?: { code?: string } }).cause?.code ?? (error as { code?: string }).code ?? "");
  if (/CERT|SELF_SIGNED|ISSUER|LEAF/.test(code)) {
    console.error(
      `Could not verify the server's certificate (${code}). The deployment's certificate comes from its own authority, so this computer must trust it.\n` +
        "Export the root (docker compose cp caddy:/data/caddy/pki/authorities/local/root.crt ./logbook-root.crt) and run again with NODE_EXTRA_CA_CERTS=./logbook-root.crt, or install it in the operating system's trust store.",
    );
    process.exit(2);
  }
  throw error;
}

async function call(name: string, args: Record<string, unknown> = {}) {
  const result = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: Array<{ type: string; text: string }> };
  const text = result.content[0]?.text ?? "";
  let data: any;
  try {
    data = JSON.parse(text);
  } catch {
    data = { error: text };
  }
  return { isError: result.isError === true, data };
}

const tools = (await client.listTools()).tools.map((t) => t.name);
console.log(`Connected. ${tools.length} tools: ${tools.join(", ")}`);

const vehicles = await call("list_vehicles");
console.log("Vehicles:", vehicles.data.map((v: { name: string }) => v.name).join(", ") || "none");
const vehicle = vehicles.data.find((v: { status: string }) => v.status === "active")?.name;
if (!vehicle) process.exit(0);

const due = await call("what_is_due", { vehicle });
console.log(`Due for ${vehicle}:`, due.data.items?.map((i: { workTypeName: string; status: string }) => `${i.workTypeName} (${i.status})`).join(", ") || "nothing");

const sessions = await call("list_charging_sessions", { vehicle, limit: 3 });
console.log(`Latest charges (${sessions.data.total} in total):`, sessions.data.sessions?.map((s: { startedAt: string; batteryEnergyKwh: number }) => `${s.startedAt.slice(0, 10)} ${s.batteryEnergyKwh} kWh`).join("; "));

const readings = await call("list_odometer_readings", { vehicle, limit: 1 });
const odometer = readings.data.readings?.[0]?.value ?? 0;

// Record a charge, the way an agent would: preview, then confirm.
const charge = { vehicle, startedAt: new Date().toISOString(), durationMinutes: 30, chargerEnergyKwh: 10, batteryEnergyKwh: 9, odometer, category: "public", chargingType: "DC", sourceName: "Smoke test charger" };
const preview = await call("record_charging_session", { ...charge, inferred: true });
if (preview.isError) {
  console.log("Recording refused:", preview.data.error);
} else {
  console.log("Preview:", preview.data.status, "(nothing stored)");
  const stored = await call("record_charging_session", { ...charge, inferred: true, confirm: true });
  console.log("Confirm:", stored.data.status ?? stored.data.error, stored.data.warnings ? JSON.stringify(stored.data.warnings.map((w: { code: string }) => w.code)) : "");
  const again = await call("list_charging_sessions", { vehicle, limit: 1 });
  console.log("Newest charge now:", again.data.sessions?.[0]?.sourceName, again.data.sessions?.[0]?.batteryEnergyKwh, "kWh");
}
await client.close();
