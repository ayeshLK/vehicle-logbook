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

// Command-line tools for your data: export, import, backup, restore and the integrity check.
// The app can stay running for everything except restore, which needs it stopped.
//
//   npm run logbook -- export <folder>
//   npm run logbook -- import <export folder or .zip> [--skip-invalid] [--check-only]
//   npm run logbook -- backup
//   npm run logbook -- restore <backup folder> --yes
//   npm run logbook -- check
//
// DATA_DIR (default ./data) says which installation to work on.
import { mkdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createApp } from "../src/app.js";
import { PackageError, restoreBackup } from "../src/data/index.js";

const [command, ...rest] = process.argv.slice(2);
const flags = new Set(rest.filter((a) => a.startsWith("--")));
const args = rest.filter((a) => !a.startsWith("--"));
const dataDir = resolve(process.env["DATA_DIR"] ?? "data");
const open = () => {
  mkdirSync(dataDir, { recursive: true });
  return createApp({ filename: join(dataDir, "vehicle.db"), ...(process.env["BACKUP_DIR"] ? { backupsDir: resolve(process.env["BACKUP_DIR"]) } : {}) });
};

function usage(): never {
  console.error(`Usage:
  npm run logbook -- export <folder>
  npm run logbook -- import <export folder or .zip> [--skip-invalid] [--check-only]
  npm run logbook -- backup
  npm run logbook -- restore <backup folder> --yes      (stop the app first)
  npm run logbook -- check
DATA_DIR says which installation to use (now: ${dataDir}).`);
  process.exit(2);
}

try {
  switch (command) {
    case "export": {
      if (!args[0]) usage();
      const app = await open();
      const manifest = await app.portability.exportToDirectory(resolve(args[0]));
      console.log(`Exported to ${resolve(args[0])}: ${Object.values(manifest.tables).reduce((n, t) => n + t.rows, 0)} records in ${Object.keys(manifest.tables).length} tables, ${manifest.attachments.count} documents, schema ${manifest.schemaVersion}.`);
      if (manifest.attachments.missingFiles.length > 0) console.log(`Warning: ${manifest.attachments.missingFiles.length} document file(s) were missing on disk and are not in the export. Run the integrity check.`);
      await app.close();
      break;
    }
    case "import": {
      if (!args[0]) usage();
      const source = resolve(args[0]);
      const isZip = source.toLowerCase().endsWith(".zip");
      const input = isZip ? { zip: new Uint8Array(await readFile(source)) } : { directory: source };
      const app = await open();
      const print = (report: Awaited<ReturnType<typeof app.portability.previewImport>>) => {
        console.log(`${report.records} records, schema ${report.schemaVersion}: ${report.clean ? "clean" : `${report.problems.length} failed`}.`);
        for (const p of report.problems) console.log(`  FAILED ${p.table} ${p.id}: ${p.reason}`);
        if (!report.clean) {
          const dependents = report.skipped.filter((s) => !s.direct);
          console.log(`  Skipping would leave out ${report.skipped.length} records (${dependents.length} only because they depend on a failed one).`);
          for (const l of report.clearedLinks) console.log(`  Would clear ${l.table} ${l.id} -> attachment ${l.attachmentId}`);
        }
      };
      if (flags.has("--check-only")) {
        print(await app.portability.previewImport(input));
      } else {
        const outcome = await app.portability.importPackage(input, flags.has("--skip-invalid") ? "skip" : "reject");
        print(outcome.report);
        console.log(outcome.stored ? `Imported ${outcome.imported!.records} records and ${outcome.imported!.attachments} documents.` : `Nothing imported. ${outcome.notStoredBecause}`);
        if (!outcome.stored) process.exitCode = 1;
      }
      await app.close();
      break;
    }
    case "backup": {
      const app = await open();
      const result = await app.portability.backups.create();
      console.log(result.valid ? `Backup made and verified: ${result.name}` : `Backup FAILED verification (${result.name}): ${result.problems.join(" ")}`);
      if (!result.valid) process.exitCode = 1;
      await app.close();
      break;
    }
    case "restore": {
      if (!args[0]) usage();
      const result = await restoreBackup({ dataDir, backupDir: resolve(args[0]), confirm: flags.has("--yes"), now: () => new Date().toISOString() });
      console.log(`Restored from ${result.restoredFrom}.${result.safetyCopy ? ` The previous state is saved in ${result.safetyCopy}.` : ""}`);
      break;
    }
    case "check": {
      const app = await open();
      const report = await app.portability.integrity();
      console.log(report.ok ? "No problems found." : `${report.problems.filter((p) => p.severity === "error").length} problem(s) found.`);
      for (const p of report.problems) console.log(`  [${p.severity}] ${p.message}`);
      console.log(`Checked ${report.checked.records} records and ${report.checked.attachmentFiles} documents.`);
      if (!report.ok) process.exitCode = 1;
      await app.close();
      break;
    }
    default:
      usage();
  }
} catch (error) {
  if (error instanceof PackageError || (error instanceof Error && error.name === "ValidationError")) {
    console.error(error.message);
    process.exit(1);
  }
  throw error;
}
