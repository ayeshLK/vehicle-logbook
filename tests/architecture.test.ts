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

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CORE_MODULE } from "../src/core/index.js";
import { DATA_MODULE } from "../src/data/index.js";
import { MCP_ADAPTER_MODULE } from "../src/adapters/mcp/index.js";
import { WEB_ADAPTER_MODULE } from "../src/adapters/web/index.js";

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return path.endsWith(".ts") && !path.endsWith(".test.ts") ? [path] : [];
  });
}

function importsOf(file: string): string[] {
  const text = readFileSync(file, "utf8");
  return [...text.matchAll(/(?:from|import)\s+["']([^"']+)["']/g)].map((m) => m[1] as string);
}

describe("module layout", () => {
  it("has the four modules from the design", () => {
    expect([CORE_MODULE, DATA_MODULE, WEB_ADAPTER_MODULE, MCP_ADAPTER_MODULE]).toEqual([
      "core",
      "data",
      "adapters/web",
      "adapters/mcp",
    ]);
  });
});

describe("layering rules", () => {
  it("keeps core independent of adapters and database drivers", () => {
    const forbidden = [/adapters/, /\/data\//, /better-sqlite3/, /kysely/, /hono/, /modelcontextprotocol/];
    for (const file of sourceFiles("src/core")) {
      for (const spec of importsOf(file)) {
        expect(forbidden.some((re) => re.test(spec)), `${file} imports ${spec}`).toBe(false);
      }
    }
  });

  it("keeps database drivers inside the data layer", () => {
    for (const dir of ["src/core", "src/adapters"]) {
      for (const file of sourceFiles(dir)) {
        for (const spec of importsOf(file)) {
          expect(/better-sqlite3|kysely/.test(spec), `${file} imports ${spec}`).toBe(false);
        }
      }
    }
  });

  it("keeps adapters from importing each other", () => {
    for (const file of sourceFiles("src/adapters/web")) {
      for (const spec of importsOf(file)) expect(spec.includes("adapters/mcp"), `${file} imports ${spec}`).toBe(false);
    }
    for (const file of sourceFiles("src/adapters/mcp")) {
      for (const spec of importsOf(file)) expect(spec.includes("adapters/web"), `${file} imports ${spec}`).toBe(false);
    }
  });
});
