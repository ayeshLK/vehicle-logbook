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

// MCP adapter: domain-operation tools for agents. Translates tool calls to core operations.
// No generic table access exists here; every tool is a meaningful domain operation that goes through the
// same application layer, and so the same validation, as the web UI.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import type { App } from "../../app.js";
import { registerAllTools } from "./register.js";

export const MCP_ADAPTER_MODULE = "adapters/mcp" as const;

const INSTRUCTIONS = [
  "This is a personal vehicle logbook for an electric vehicle. Use the tools to record weekly checks, charging sessions and service visits, and to read what is due and how the vehicle is doing.",
  "Look up existing names (lookup_names) before recording, so you reuse the owner's spellings for charging sources, work types, providers and detail keys.",
  "Writes are validated exactly as in the web app. A write that triggers a warning is NOT stored: show the warning to the owner, and only if they accept repeat the same call with confirm: true.",
  "If you inferred a value rather than being told it (for example a date from 'yesterday'), set inferred: true to get a preview, show it to the owner, then repeat with confirm: true.",
  "Never invent numbers. Ask the owner when a required value is missing.",
].join("\n");

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
}

function bearerToken(header: string | null): string | null {
  const match = header?.match(/^Bearer\s+(\S+)$/i);
  return match ? match[1]! : null;
}

/**
 * The HTTP handler for the agent endpoint. Every request must carry the agent's token; the access level is read
 * fresh on each request, so a change in the settings applies to the very next call. Requests are stateless: a new
 * server is built per request, so nothing about one agent session can leak into another.
 */
export function createMcpHandler(app: App): (request: Request) => Promise<Response> {
  return async (request) => {
    const level = await app.agent.authenticate(bearerToken(request.headers.get("authorization")));
    if (!level) {
      return json(401, { error: "unauthorized", message: "A valid agent token is required." }, { "www-authenticate": 'Bearer realm="vehicle-logbook"' });
    }
    const server = new McpServer({ name: "vehicle-logbook", version: "0.1.0" }, { instructions: INSTRUCTIONS });
    registerAllTools(server, { app, level });
    const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    await server.connect(transport);
    return transport.handleRequest(request);
  };
}
