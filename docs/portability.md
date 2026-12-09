# Your data: export, import, backups and moving house

Your records belong to you. This page covers how to take them out, put them back, keep safe copies, and move to a
different database one day. Everything here is on the **Data** screen of the app (`#/data`), and most of it is also a
command (`npm run logbook -- …`). Commands work on the installation named by `DATA_DIR` (default `./data`).

## Two kinds of copy

| | What it is | Use it for |
| --- | --- | --- |
| **Export** | Plain JSON files plus your documents, in a documented format that does not depend on SQLite | Keeping your data in a form that outlives the app; moving to another installation or database |
| **Backup** | An exact copy of the database file and the documents folder | Getting back to precisely where you were after a disk failure or a mistake |

A backup is the quickest way to recover. An export is the way out if the database ever changes.

## Full export

On the Data screen choose **Download a full export (.zip)**, or from the command line:

```
npm run logbook -- export ./my-export
```

The export holds a `manifest.json`, one `data/<table>.json` file per table (every record with its history, the settings you
changed, and the agent's change list), and every document under `attachments/`. A `README.txt` inside explains the format.
It records the database version it was made from, and a checksum for every file so damage is detected.
**The agent's access token is never included.**

Units are plain: timestamps are UTC ISO 8601 text, money is an integer in minor units with a currency
(`1850000` + `LKR` is 18,500.00), energy is an integer in watt-hours, missing values are `null` (never `0`).

### Spreadsheets

**Download spreadsheets** gives a zip with one CSV per kind of record (charging sessions, service records, odometer readings,
measurements), with readable columns (kWh, money in the main unit, the vehicle's name). It is for looking at your data in a
spreadsheet. It cannot be imported back.

## Importing

An import loads an export into an **empty** logbook (for example a new data folder). It will not merge into or overwrite a
logbook that already has vehicles; that protects what you have.

```
DATA_DIR=./new-data npm run logbook -- import ./my-export          # a folder, or my-export.zip
DATA_DIR=./new-data npm run logbook -- import ./my-export --check-only
```

The whole file is checked **before anything is stored**: every value must have the right type (no text where a number
belongs), required values must be present, values must be in their allowed ranges, every relationship must point at a
record that exists, and every document must be present and match its checksum. You get a list of every record that fails,
with the reason.

- **A clean file** imports without any further choice.
- **If anything fails, the default is to reject the whole import.** Nothing is stored, and the report tells you what to fix.
- **Or you can skip the invalid records** (`--skip-invalid`, or the button on the Data screen). Every valid record is imported
  and the invalid ones are left out, **together with everything that depends on them**:

  | If this fails | These go with it |
  | --- | --- |
  | A charging session | its odometer reading |
  | A service record | its details, the measurements made from them, its work types and next-due values, its odometer reading and its documents |
  | A vehicle | everything the vehicle owns |
  | A document file (missing, wrong size, or altered) | only the document; the record stays and the link to it is cleared |

  Every skipped record is listed with its reason, marked as failed itself or as skipped because of another record. You can
  save that report from the Data screen.

An export made by an **older** version is read as it was and brought up to date. One made by a **newer** version is refused
with a message, and nothing is stored.

### Check that an export is good

`--check-only` (or choosing a file on the Data screen) validates without importing. A reliable end-to-end check is to export,
import into a scratch folder, and compare:

```
npm run logbook -- export ./my-export
DATA_DIR=./scratch npm run logbook -- import ./my-export
DATA_DIR=./scratch npm run logbook -- export ./scratch-export
diff -r ./my-export/data ./scratch-export/data && echo identical
```

## Backups

```
npm run logbook -- backup
```

or **Back up now** on the Data screen. A backup is a folder in `<DATA_DIR>/backups` (or `BACKUP_DIR`) holding the database,
the documents and a `backup.json`. It is made while the app keeps running.

**Every backup is verified**: it is restored to a temporary place and read back (checksum, database integrity check, record
counts, every document present and unchanged). A backup that fails is renamed `….FAILED`, is **not** counted as a valid
backup, and the Data screen shows the reason.

### Automatic backups

While the app is running it backs up every 24 hours (checked every ten minutes, so a computer that was asleep catches up)
and keeps the newest 7. The oldest valid backups beyond that are removed; the most recent failed one is kept so you can look at it.

| Setting (environment variable) | Default | Meaning |
| --- | --- | --- |
| `BACKUP_EVERY_HOURS` | `24` | Hours between backups; `0` turns them off |
| `BACKUP_KEEP` | `7` | How many valid backups to keep |
| `BACKUP_DIR` | `<DATA_DIR>/backups` | Where backups go |

**Copy your backups off this computer.** A backup on the same disk does not survive the disk. Pointing `BACKUP_DIR` at a
folder that a cloud-sync tool or an external drive covers is the simplest way.

## Restoring

Restoring replaces **everything** with the backup's state, so it asks first, saves a safety copy of what it replaces, and
either completes fully or changes nothing.

From the command line, with the app **stopped**:

```
npm run logbook -- restore ./data/backups/backup-20260310-020000 --yes
```

From the Data screen, choose **Restore…** on a backup and type `RESTORE`. The app cannot replace the database it is using,
so the restore is carried out the next time you start the app. If it cannot be done, your data is left exactly as it was and
the Data screen says why.

What happens, in order: the backup is checked (a damaged one is refused and nothing is touched); the current state is saved to
`<DATA_DIR>/safety/safety-<time>`, itself a restorable backup; the backup's files are prepared beside the live ones and brought
up to date if they are from an older version; then they are swapped in, and swapped back if anything goes wrong.

## Integrity check

```
npm run logbook -- check
```

or **Run the check** on the Data screen. It checks the database itself, every document against its stored checksum, files in the
documents folder that no record owns, and links between records (a reading whose charge is gone, a charge with no reading, a
detail linked to another record's document). It reports every problem and **changes nothing**. Notes such as "a document kept
after its record was deleted" are information, not damage.

## Deleting a vehicle permanently

On the Data screen, **Delete a vehicle permanently**: it offers a full export first, then asks you to type the vehicle's exact
name. It removes the vehicle, all its records and its document files. Things shared with other vehicles (work types,
charging sources, metrics, settings) stay. Marking a vehicle sold or retired instead keeps its history.

## Moving to a different database

The export is the way out. Its format is described in the `README.txt` inside it and uses no database-specific features.

1. Export (full export, above) and keep the zip or folder.
2. Create the same tables in the new database. The table and column names, types and relationships are in
   `src/data/migrations/index.ts`, and `docs/data-conventions.md` explains the rules behind them. They avoid database-specific
   features, so they translate directly to a server database such as PostgreSQL.
3. Load each `data/<table>.json` file in the order of `manifest.json`'s `tables` (parents before children).
4. Copy the files from `attachments/` into the new installation's documents store; the `attachments` table's `storage_name`
   column names each file.
5. Check the move with the integrity ideas above: counts per table match `manifest.json`, and each document's SHA-256 matches
   the `checksum_sha256` in its row.

The import path in this app proves the format is complete: an export imported into an empty installation reproduces every
record, its history and its documents exactly (this is part of the automated tests).
