# Design

## Context

Greenfield, single-owner, self-hosted tool for one EV. Writers are few (the owner on the web, an agent over MCP, possibly a reminder job), data volume is small (thousands of rows over a decade) and the data cannot be recreated, so integrity and portability matter more than scale. See proposal.md for motivation and the specs for behavior.

Known inputs: a garage service report (odometer, next-service odometer, SOC, pack and cell voltages, 12V, notes, job details, VIN and a wheel alignment record), charging-app data (time, rate, charger-side energy) and vehicle-side battery energy and SOC read per session, weekly odometer readings, optional 12V and pack voltage checks.

## Goals / Non-Goals

**Goals:**
- A dependable record store that stays correct as records are edited.
- Core logic independent of the web, API and MCP adapters, so all three apply identical rules.
- A data layer that keeps a later move to a server database inexpensive.

**Non-Goals:**
- Concurrent multi-user writes, multi-tenancy or fleet features.
- Microservices, message brokers, event sourcing, vector databases, embedded LLMs.
- Choosing the application language, web framework or chart library (decided in implementation planning).

## Decisions

### 1. Relational store, SQLite by default
The data is relational (everything hangs off a vehicle; measurements link to service records and attachments), volumes are tiny and queries are joins and aggregates. SQLite in WAL mode with a busy timeout handles the few concurrent writers (web, MCP, background job) comfortably, needs no server, and backs up as a file plus the attachments folder.
*Alternatives:* Postgres (more than a single-owner tool needs; operational cost); document or time-series stores (lose constraints and add nothing at this volume).

### 2. Keep a migration path to a server database
Treated as a design constraint so "we can migrate later" stays true:
- All database access goes through one data-access layer using standard SQL; no SQLite-only functions or syntax in core queries; core queries do not depend on JSON functions.
- Versioned migrations from the first table.
- Strict typing: use SQLite strict tables and explicit constraints so loose values that a server database would reject are rejected now.
- Portable columns: UTC timestamps with explicit zone; money and energy as decimals or integers in minor units, never floats; generated IDs (for example UUIDs) rather than reliance on rowid behavior.
- Foreign-key enforcement enabled on every connection.
- A complete, tested export/import (see data-portability) is the database-independent escape hatch: dump from one database, load into another.

*Trigger to revisit:* a real need for multiple users or concurrent writes. Until then, no second database is run or tested.

### 2a. Import validates first, then rejects or skips
An import always validates the whole file first and reports failing records (attachment integrity, referential integrity, strict typing). The default on any failure is to reject the whole import and store nothing; the owner may instead choose to skip invalid records. Skipping cascades to dependents (a skipped service record takes its key/values, measurements, due items, odometer reading and attachments; a skipped vehicle takes everything it owns), while a skipped attachment leaves its record in place and clears links to it. Every skipped record, direct or dependent, is listed with its reason in a saved report. Restoring a backup stays all-or-nothing, since a partial restore of a physical backup is more dangerous than a partial import of a logical export. Backups run automatically on a schedule with retention and verification; copies off the device are the owner's responsibility and are documented. CSV export is provided for spreadsheets; CSV import of historic data is deferred because past sessions would lack the now-required odometer and energy fields.

### 3. Attachments on disk, metadata in the database
Files are stored unmodified in a managed directory; the database holds name, type, size, checksum and links to the owning record and, optionally, to individual key/value pairs. Blobs in the database make backups heavy and add nothing. Backup and export always cover database and directory together; checksums detect missing or altered files.

### 4. Key/value pairs as rows, promotable to metrics
Service details are stored as rows (key, original text, optional numeric value, optional unit), not a JSON column, so they remain queryable and chartable. Metrics are definitions (data), not columns, so adding one needs no schema change. Promotion converts a key's numeric history into measurements. Key suggestions (UI and MCP) reduce inconsistent spellings. Value changes keep history.
*Alternative:* JSON column on the service record: simpler, but hard to trend and easy to fragment.

### 4a. Metrics are the common currency for charts
Measured metrics (user-defined, plus built-in starters for 12V, pack and cell voltages) and derived metrics (efficiency, capacity estimate, charging efficiency, power, cell spread) share one metric interface so the chart view treats them alike; derived ones are read-only and computed. A promoted key and its measurement are one record, so edits stay consistent. Limits are optional lower and upper bounds, since some metrics worsen downward (tread) and others upward (cell spread). A measurement's unit must equal its metric's unit (no silent conversion). Measurements carry optional context (rest state, SOC, temperature) and an optional before/after phase, with charts defaulting to "after". A weekly-check entry records the odometer and optional readings in one step.

### 5. Derived analytics are computed, not stored as facts
Efficiency, capacity estimate, charging efficiency and charging power trends are computed from raw records so corrections propagate. Results may be cached but must be rebuildable. Each result carries its basis (energy side, charging type, sessions used and excluded).

### 5a. Efficiency is corrected for stored energy
Energy charged between two odometer readings equals energy used only if the battery is at the same level at both ends. Efficiency therefore adds the change in stored energy (SOC times capacity, using the capacity estimate else the rated capacity) and is labelled "uncorrected" when SOC or capacity is missing. Windows shorter than a minimum distance (default 50) merge with the next, and monthly and rolling figures lead the UI, because per-window values are noisy. Because every charging session creates its own odometer reading, a window between consecutive readings never has a session strictly inside it; charged energy appears inside a window only once short windows are merged. Most windows therefore get their energy from the state-of-charge difference at their two ends, which is why the correction matters. Starting defaults, tuned on real data (task 10.3): minimum SOC change 30 points for the capacity estimate, cell-spread SOC tolerance 10 points, projection minimum 4 points.

### 6. Both energy figures on every session
Every session records charger-side energy (from the charging app) and battery-side energy (from the vehicle), plus AC/DC type and odometer. Nothing is guessed or declared per source: cost uses charger-side, driving efficiency uses battery-side, the capacity estimate uses battery-side energy divided by SOC change (so AC and DC both qualify), and per-session charging efficiency (battery/charger) is its own metric trended separately for AC and DC. Capacity estimates use only sessions with a large enough SOC change and are labelled as estimates on the vehicle's displayed SOC, not state of health. A session where battery-side exceeds charger-side beyond a tolerance warns and needs confirmation.
*Alternative rejected:* declaring one energy basis per charging source. It only works if the owner records one figure, and leaves capacity estimates approximate for AC. Recording both removes the ambiguity at the cost of a second number per charge.

### 6a. Garage report shapes the first metrics
The owner's report provides odometer, next-service odometer, SOC, pack voltage, min/max cell voltage, 12V voltage, notes, job/advisor/technician, VIN and a wheel alignment record. It does not provide state of health, tyre tread or brake pad thickness, so the first charted metrics are efficiency, capacity estimate, charging efficiency, charging power (average derived, peak optional), 12V voltage and cell voltage spread. A full power-against-SOC curve is deferred because per-second app data is impractical to capture by hand; a spot reading such as "DC power at about 50% SOC" can later be recorded as an ordinary promoted metric without any redesign. Cell spread is derived (max minus min) and only comparable at similar SOC; pack voltage is stored with SOC and not charted alone.

### 6b. Service identifiers, next-due and alignment
Job number, advisor, technician and report VIN are first-class optional fields on the service record (VIN compared to the vehicle's). A visit is one record with one or more work types (a managed, owner-extensible list: service, wheel alignment, repair, inspection to start); next-due odometer and date attach to each work type within the record, and the latest visit including a work type with a next-due value is that work type's current due item. This mirrors the owner's real report, where one visit covered both a service and a wheel alignment, with one job number, cost and set of documents. *Alternative considered:* separate records per type (simpler per record, but the visit's provider, date, odometer and job number would be entered twice); not chosen. Wheel alignment is a work type; its readings use key/value pairs with an optional group label and before/after phase. The owner confirmed the alignment printout has before and after values, so the phase marker is used.

### 6c. The car may show only a battery percentage
Many cars show the battery level but no energy added. A session therefore records how its energy into the battery is known: read from the vehicle, or worked out as the change in state of charge times the rated capacity (marked "from battery level"). Worked-out energy is good enough for the efficiency correction, which depends on the percentage change anyway, and for the charger-side loss factor (grid energy per unit of stored energy). It cannot feed the capacity estimate or the charging efficiency, because both would then just return the rated capacity back: those are shown only from measured sessions, and the interface says why they are missing. For these vehicles the health indicator is charger energy per 1% of battery, which needs only the charger figure and the two percentages. Consistency warnings for worked-out energy are looser (15% above the charger figure, or under 60% of it) because the figure carries the rounding of the displayed percentage and any gap between rated and real capacity.

### 7. Charts state their limits
Projections appear only above a minimum point count; missing readings are gaps; points can be separated by source; odometer or time axis is switchable. Projection method is a simple linear fit initially.

### 8. Adapters share one application layer
Web UI, REST API and MCP server call the same application layer, so validation is identical. MCP exposes domain operations (not table CRUD) and requires authentication. Validation warnings are returned to the agent and a write is stored only when the identical call is repeated with explicit confirmation, so an agent cannot silently confirm a warning; inferred values get a preview step. Access has three levels (read-only default, write without delete, full), deletions and corrections need explicit confirmation, and agent-made changes are audited with previous values. Query results are bounded and paged. Natural-language parsing lives in the agent, not the application; the application only exposes tools and validates input, and it does not interpret attached files in this slice. The application is fully usable without an agent.

### 9. One odometer history, with state of charge, feeds every distance calculation
Readings from manual and weekly checks, charging sessions, service visits and vehicle sale or retirement live in one history tagged by origin and kept in sync with the origin record (edits and deletes propagate; origin-owned readings are edited only through their record). Manual and service readings may carry an SOC; a session contributes its end SOC to the window it starts and its start SOC to the window it ends, and its charged energy counts only for windows it falls strictly inside. Distance, due status, efficiency windows and the ordering and jump checks all read this one history. Each vehicle has one distance unit, locked once data exists.

### 10. Configurable defaults live in one settings store
Thresholds and tolerances are settings with documented defaults, validated, and included in exports: odometer jump ceiling 1,000 units/day; duplicate session tolerance 30 minutes and 2% energy; battery-above-charger tolerance 2%; minimum SOC change for a capacity estimate 30 points; capacity used for efficiency correction is the median of the last 5 estimates; minimum efficiency window 50 units; cell-spread SOC tolerance 10 points; projection minimum 4 points; due-soon window 1,000 units or 30 days; stale-odometer threshold 14 days; due-date estimate needs 3 readings in 30 days. All are starting values, tuned on real data (task 10.3).

## Risks / Trade-offs

- [Inconsistent keys fragment a trend] → key suggestions, MCP key lookup, promotion to metrics.
- [Two energy figures per charge is more entry effort] → both required on purpose, since accuracy depends on both; agent entry and consistency warning reduce friction and typos.
- [Displayed SOC is not true SOC and is rounded] → minimum SOC-change filter, consistent display source, rolling aggregate rather than per-session lines.
- [Sparse measurements mislead] → guarded projection, visible point counts.
- [Backup loses attachments] → single backup operation covering both; round-trip restore test.
- [SQLite-specific habits creep in] → single data-access layer, strict types, export/import round-trip test; optionally run the schema against a server database in CI if migration becomes likely.
- [Agent writes wrong values] → same validation as the UI, warnings need an explicit repeat-with-confirmation, preview for inferred values, read-only by default, confirmation for deletes and corrections, and an audit of agent changes.
- [Scope grows because generation is cheap] → the slice is bounded by the out-of-scope list in the proposal; validate on real data before extending.

## Migration Plan

Greenfield: no migration of existing data. Initial schema is created by the first migration. Rollback is restoring the previous backup. A future move to a server database follows export from the current store and import into the new one, verified by the round-trip test.

## Open Questions

- SOH, tread and pad readings are absent from the garage report; they may be added later through owner-taken measurements without redesign.
- All defaults in decision 10 are starting values, to be tuned on real data (task 10.3).
- Decided: no documented REST/OpenAPI API in this slice. The web adapter exposes only the HTTP endpoints the UI needs; a public API is added when something else needs it. Stack chosen in docs/stack.md.
