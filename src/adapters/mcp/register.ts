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

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerChangeTools } from "./tools-changes.js";
import { registerQueryTools } from "./tools-query.js";
import { registerTools, type ToolContext } from "./tools.js";

/** Every tool the agent endpoint offers. Access levels are checked inside each tool, so all are always listed. */
export function registerAllTools(server: McpServer, ctx: ToolContext): void {
  registerTools(server, ctx);
  registerChangeTools(server, ctx);
  registerQueryTools(server, ctx);
}
