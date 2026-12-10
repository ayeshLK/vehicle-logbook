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

// Puts the Apache-2.0 licence header at the top of every source file, and checks that none is missing.
//
//   npm run license:headers          adds the header to any source file that lacks it (safe to re-run)
//   npm run license:check            lists files without it and exits with an error (also enforced by a test)
import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { basename, extname, join, relative, resolve } from "node:path";

export const COPYRIGHT = "Copyright 2026 Ayesh Almeida";

const BODY = [
  `Licensed under the Apache License, Version 2.0 (the "License");`,
  `you may not use this file except in compliance with the License.`,
  `You may obtain a copy of the License at`,
  ``,
  `    http://www.apache.org/licenses/LICENSE-2.0`,
  ``,
  `Unless required by applicable law or agreed to in writing, software`,
  `distributed under the License is distributed on an "AS IS" BASIS,`,
  `WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.`,
  `See the License for the specific language governing permissions and`,
  `limitations under the License.`,
];

const LINES = [COPYRIGHT, "", ...BODY];

/** The header in each file type's comment syntax. */
export function headerFor(extension: string): string | null {
  switch (extension) {
    case ".ts":
    case ".tsx":
    case ".mts":
      return `${LINES.map((l) => (l === "" ? "//" : `// ${l}`)).join("\n")}\n`;
    case ".css":
      return `/*\n${LINES.map((l) => (l === "" ? " *" : ` * ${l}`)).join("\n")}\n */\n`;
    case ".yml":
    case ".yaml":
    case ".sh":
    case ".dockerfile":
      return `${LINES.map((l) => (l === "" ? "#" : `# ${l}`)).join("\n")}\n`;
    case ".html":
      return `<!--\n${LINES.map((l) => (l === "" ? "" : `  ${l}`)).join("\n")}\n-->\n`;
    default:
      return null;
  }
}

const SKIP = new Set(["node_modules", "dist", "data", "demo-data", ".git"]);
const ROOTS = ["src", "web", "tests", "scripts"];
const ROOT_FILES = ["vitest.config.ts", "Dockerfile", "docker-compose.yml", "docker-compose-dev.yml", "docker/docker-compose.domain.yml", "docker/Caddyfile.domain", ".github/workflows/ci.yml", ".github/workflows/release.yml", ".github/dependabot.yml"];

/** The comment style is chosen by extension; a Dockerfile has none, so it is recognised by name. */
export const kindOf = (path: string): string => (basename(path) === "Dockerfile" || basename(path).startsWith("Caddyfile") ? ".dockerfile" : extname(path));

export function sourceFiles(base: string): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      if (SKIP.has(name)) continue;
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (headerFor(kindOf(path)) !== null) out.push(path);
    }
  };
  for (const root of ROOTS) walk(join(base, root));
  for (const file of ROOT_FILES) out.push(join(base, file));
  return out.sort();
}

export const hasHeader = (text: string) => text.slice(0, 1200).includes("Licensed under the Apache License, Version 2.0");

/** Adds the header, after a shebang or an HTML doctype where there is one. */
export function withHeader(text: string, extension: string): string {
  const header = headerFor(extension)!;
  if (extension === ".html") {
    const doctype = text.match(/^\s*<!doctype[^>]*>\s*\n?/i);
    return doctype ? `${doctype[0].trimEnd()}\n${header}${text.slice(doctype[0].length)}` : `${header}\n${text}`;
  }
  // A first line that has to stay first (a shebang, or a Dockerfile parser directive) keeps its place.
  const firstLine = text.split("\n", 1)[0] ?? "";
  const shebang = firstLine.startsWith("#!") || /^#\s*syntax\s*=/i.test(firstLine) ? `${firstLine}\n` : "";
  return `${shebang}${header}\n${text.slice(shebang.length)}`;
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname)) {
  const base = resolve(".");
  const check = process.argv.includes("--check");
  const missing = sourceFiles(base).filter((f) => !hasHeader(readFileSync(f, "utf8")));
  if (check) {
    if (missing.length > 0) {
      console.error(`${missing.length} file(s) have no licence header:\n${missing.map((f) => `  ${relative(base, f)}`).join("\n")}\nRun: npm run license:headers`);
      process.exit(1);
    }
    console.log(`All ${sourceFiles(base).length} source files have the licence header.`);
  } else {
    for (const file of missing) writeFileSync(file, withHeader(readFileSync(file, "utf8"), kindOf(file)));
    console.log(`Added the licence header to ${missing.length} file(s); ${sourceFiles(base).length - missing.length} already had it.`);
  }
}
