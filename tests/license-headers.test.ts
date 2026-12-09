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

import { readFileSync } from "node:fs";
import { extname, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { COPYRIGHT, hasHeader, headerFor, sourceFiles, withHeader } from "../scripts/license-headers.mjs";

describe("licence headers", () => {
  it("are on every source file, so a new file without one fails here (run `npm run license:headers` to add it)", () => {
    const base = resolve(".");
    const missing = sourceFiles(base)
      .filter((f) => !hasHeader(readFileSync(f, "utf8")))
      .map((f) => relative(base, f));
    expect(missing).toEqual([]);
  });

  it("carry the copyright line and the Apache-2.0 text in the form of the project's reference file", () => {
    const ts = headerFor(".ts")!;
    expect(ts.split("\n")[0]).toBe(`// ${COPYRIGHT}`);
    expect(ts).toContain('// Licensed under the Apache License, Version 2.0 (the "License");');
    expect(ts).toContain("//     http://www.apache.org/licenses/LICENSE-2.0");
    expect(ts.trimEnd().endsWith("// limitations under the License.")).toBe(true);
  });

  it("is added once, after a shebang or an HTML doctype, and never twice", () => {
    const shebang = withHeader("#!/usr/bin/env node\nconsole.log(1);\n", ".ts");
    expect(shebang.startsWith("#!/usr/bin/env node\n// Copyright")).toBe(true);
    const html = withHeader("<!doctype html>\n<html></html>\n", ".html");
    expect(html.startsWith("<!doctype html>\n<!--")).toBe(true);
    expect(hasHeader(withHeader("export {};\n", extname("x.ts")))).toBe(true);
    expect(withHeader("export {};\n", ".ts").match(/Licensed under/g)).toHaveLength(1);
  });
});
