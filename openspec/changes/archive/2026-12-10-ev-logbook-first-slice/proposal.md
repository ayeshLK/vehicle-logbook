# Proposal

## Why

An EV owner's records (service reports, charging sessions, odometer readings, battery and 12V checks) are scattered across garage documents, charging apps and notes, so trends such as efficiency, apparent battery capacity and 12V health are invisible until something goes wrong. Existing open-source logbooks cover maintenance and fuel well but are not built around EV charging, structured measurements, trend graphs or natural-language agent entry. Building is now cheap; the scarce resource is real, dense data, so the first step is a thin slice used on one real vehicle.

## What Changes

- Add a vehicle record with odometer history (weekly readings supported).
- Add EV charging session records (charger-side and battery-side energy, odometer, duration, cost, optional peak power, start/end state of charge, category, AC/DC type and an optional named charging source). Every session records both energy figures, so cost, efficiency, charging loss and the capacity estimate each use the right one without assumptions.
- Add service records with free-text notes, free-form key/value pairs (with optional unit) and attachments (garage documents) linked to the record.
- Add service identifiers (job number, service advisor, technician, VIN as printed on the report), grouped key/value pairs with an optional before/after marker (for wheel alignment), and one or more work types per visit (service, wheel alignment, repair, inspection, extensible).
- Add next-service tracking: each work type on a visit can record its own next-due odometer and date, and the system answers "what is due".
- Add a weekly-check entry (odometer with optional SOC, 12V and pack voltage), built-in starter metrics for the voltages in the owner's garage report, and computed analytics exposed as built-in derived metrics.
- Add metric definitions and the ability to promote a recurring key to a chartable metric; record measurements with provenance (source and method).
- Add trend charts per metric with an odometer/time x-axis toggle, optional lower and upper limit lines, before/after phases for alignment readings, and a projection hidden when data is too sparse.
- Add derived EV analytics computed from raw records: energy efficiency (kWh/100km), apparent battery capacity estimate (from energy and SOC change, labelled as an estimate), per-session charging efficiency, charging power trends (average derived from energy and duration, optional peak), and cell voltage spread (max minus min cell voltage, compared at similar SOC).
- Add an MCP interface exposing domain operations (weekly check, charging, service records, corrections, file attachment, what is due, trend and analytics queries) with explicit confirmation of warned writes, three access levels (read-only by default) and an audit of agent changes.
- Add data portability: a complete, re-importable export (with a choice between rejecting a bad import or skipping invalid records), CSV export, scheduled verified backups, safe restore, an integrity check and permanent vehicle deletion.
- Out of scope: PHEV/HEV/ICE support, anomaly detection, agent extraction from documents, component identity tracking, telemetry integrations, push notifications, multi-user and multi-vehicle dashboards, CSV import of historic data, and a full charging power-against-SOC curve.

## Capabilities

### New Capabilities
- `vehicle-odometer`: vehicle identity, sold/retired status, one distance unit, and one odometer history with plausibility checks.
- `charging-sessions`: EV charging session records with both energy figures, category, AC/DC type, SOC and optional named sources.
- `service-records`: service visits with work types, notes, key/value pairs, optional cost and linked attachments.
- `service-due`: next-service odometer/date per work type, due-soon status and a home-screen due list.
- `metrics-and-measurements`: metric definitions, key promotion, and measurements with provenance.
- `trend-charts`: per-metric trend views, limit lines, before/after phases and guarded projections.
- `ev-analytics`: derived efficiency, battery capacity estimate, charging efficiency and charging power trends.
- `agent-interface`: MCP tools for recording and querying through domain operations.
- `data-portability`: export/import with reject-or-skip handling, backup/restore with attachments, integrity check, vehicle deletion, and portability constraints on the data layer.

### Modified Capabilities
<!-- None: the project has no existing specs. -->

## Impact

- New application, greenfield: a relational SQLite store behind a single data-access layer, attachments stored as files on disk with metadata in the database, a mobile-friendly web UI, and an MCP server.
- No existing code, APIs or systems are affected.
