# data-portability Specification

## Purpose

Defines how the owner keeps control of their data: complete export and import with a choice of how to handle invalid records, backup and restore including attachments, integrity checking, permanent deletion, and constraints on the data layer that keep a move to a different database inexpensive.

## Requirements

### Requirement: Complete export
The system SHALL export all of the owner's data in a documented, database-independent format together with the attachment files, covering every record type including history, the agent audit trail and configuration, and excluding secrets such as agent credentials. The export SHALL carry the schema version.

#### Scenario: Full export
- **WHEN** the owner requests an export
- **THEN** the output contains every record type, its history, the audit trail, the configuration and every attachment file, and states its schema version

#### Scenario: Secrets excluded
- **WHEN** an export is produced
- **THEN** it contains no agent credentials

### Requirement: Spreadsheet export
The system SHALL offer a plain CSV export of charging sessions, service records, odometer readings and measurements for use in a spreadsheet, with no guarantee that it can be re-imported.

#### Scenario: CSV export
- **WHEN** the owner requests the CSV export
- **THEN** one CSV file per record type is produced with a header row and one row per record

### Requirement: Validate before importing
The system SHALL validate an entire import file before storing anything and SHALL show a report of every record that fails validation, with the reason.

#### Scenario: Report before import
- **WHEN** the owner starts an import of a file containing one record with text in a numeric field
- **THEN** the system lists that record and the reason and stores nothing until the owner chooses how to proceed

#### Scenario: Clean file
- **WHEN** the file has no failing records
- **THEN** the import proceeds without further choice

### Requirement: Reject the whole import by default
The system SHALL, when any record fails validation (attachment integrity, referential integrity or strict value typing), reject the whole import and store nothing unless the owner explicitly chooses to skip invalid records.

#### Scenario: Default rejection
- **WHEN** an import has one failing record and the owner takes the default action
- **THEN** nothing is imported, existing data is unchanged and the report is available

### Requirement: Optionally skip invalid records
The system SHALL let the owner choose to import all valid records while skipping each failing one, SHALL also skip the records that depend on a skipped record, and SHALL produce a report of every skipped record, whether skipped directly or as a dependent, with the reason.

#### Scenario: Skip one record
- **WHEN** one charging session fails strict typing and the owner chooses to skip invalid records
- **THEN** every other record is imported, that session and the odometer reading it created are skipped, and both appear in the report

#### Scenario: Dependents of a skipped service record
- **WHEN** a service record fails validation and the owner chooses to skip invalid records
- **THEN** its key/values, measurements, due items, odometer reading and attachments are skipped too and listed as dependents

#### Scenario: Skipped vehicle
- **WHEN** a vehicle record fails validation and the owner chooses to skip invalid records
- **THEN** all data belonging to that vehicle is skipped and the report states how many records that includes

#### Scenario: Altered attachment
- **WHEN** an attachment file does not match its checksum and the owner chooses to skip invalid records
- **THEN** the attachment is skipped, the service record is imported, any key/value link to the attachment is cleared, and the report names each affected link

#### Scenario: Report kept
- **WHEN** an import has finished with skipped records
- **THEN** the owner can view and save the report of skipped records

### Requirement: Re-importable export
The system SHALL import its own export into an empty installation and reproduce the original data.

#### Scenario: Round trip
- **WHEN** an export is imported into an empty installation
- **THEN** all records, relationships and attachments match the original, including key/value history and measurement provenance

### Requirement: Schema version compatibility
The system SHALL import an export or backup made by an older schema version by applying migrations, and SHALL refuse one made by a newer version than it understands with a clear message.

#### Scenario: Older export
- **WHEN** the owner imports an export from an older version
- **THEN** it is migrated and imported

#### Scenario: Newer export
- **WHEN** the owner imports an export from a newer version
- **THEN** the import is refused and nothing is stored

### Requirement: Backup and restore with attachments
The system SHALL provide a backup that includes the database and attachment files, and a restore that returns the system to the backed-up state.

#### Scenario: Restore
- **WHEN** a backup is restored to a clean installation
- **THEN** records and attachments are identical to those at backup time

### Requirement: Scheduled automatic backups
The system SHALL create backups automatically on a schedule to a configurable folder, SHALL keep a configurable number of recent backups, and SHALL verify each backup by checking it can be read and restored.

#### Scenario: Daily backup
- **WHEN** the schedule is daily with seven backups kept
- **THEN** a backup is created each day and the oldest beyond seven is removed

#### Scenario: Failed verification
- **WHEN** a backup fails verification
- **THEN** the system reports it to the owner and does not count it as a valid backup

### Requirement: Safe restore
The system SHALL require explicit confirmation before a restore, SHALL save a safety copy of the current state first, and SHALL apply a restore completely or not at all.

#### Scenario: Restore over existing data
- **WHEN** the owner restores a backup into an installation that already has data
- **THEN** the system asks for confirmation, saves a safety copy and then restores

#### Scenario: Damaged backup
- **WHEN** a backup fails validation during restore
- **THEN** the restore is refused and the current data is unchanged

### Requirement: Integrity check
The system SHALL provide an integrity check covering the database, attachment checksums and orphaned or inconsistent records, SHALL report every problem found and SHALL NOT change anything automatically.

#### Scenario: Altered attachment
- **WHEN** an attachment file on disk no longer matches its stored checksum
- **THEN** the integrity check reports it

#### Scenario: Missing attachment
- **WHEN** an attachment file is missing from disk
- **THEN** the integrity check reports it

### Requirement: Referential integrity
The system SHALL enforce relationships between records so that orphaned records cannot be stored.

#### Scenario: Orphan prevented
- **WHEN** a measurement references a service record that does not exist
- **THEN** the system rejects it

### Requirement: Strict value typing
The system SHALL reject values that do not match their declared type rather than storing them loosely.

#### Scenario: Text in a numeric field
- **WHEN** non-numeric text is submitted for energy in kWh
- **THEN** the system rejects it

### Requirement: Permanently delete a vehicle
The system SHALL let the owner permanently delete a vehicle and all data and attachment files belonging to it, SHALL offer an export first and SHALL require explicit confirmation naming the vehicle.

#### Scenario: Delete with export offered
- **WHEN** the owner chooses to delete a vehicle
- **THEN** the system offers a full export, asks the owner to type the vehicle's name to confirm and then removes the vehicle, its records and its attachment files

### Requirement: Portable schema evolution
The system SHALL change its stored schema only through versioned migrations that preserve existing data.

#### Scenario: Upgrade
- **WHEN** the application is upgraded to a version with schema changes
- **THEN** existing records are preserved after migrations run
