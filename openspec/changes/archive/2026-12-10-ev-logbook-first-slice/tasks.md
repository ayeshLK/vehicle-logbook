# Tasks

## 1. Foundations

- [x] 1.1 Decide language, web framework and chart library in a short note (docs/stack.md) and verify it records the choice and the reasons
- [x] 1.2 Scaffold the project with core, data-access layer, and web (HTTP) and MCP adapter modules, with no public REST API in this slice; verify the build and an empty test run succeed
- [x] 1.3 Set up SQLite (WAL, busy timeout, foreign keys on per connection) with a versioned migration runner; verify a fresh database migrates and a test confirms foreign-key enforcement
- [x] 1.4 Add strict-typing and portable-column conventions (UTC timestamps, minor-unit or decimal money/energy, generated IDs) to docs/data-conventions.md; verify a schema test rejects a text value in a numeric column
- [x] 1.5 Implement a validated settings store holding every configurable threshold with its documented default (design decision 10); verify defaults load, an invalid value is rejected and a changed value takes effect

## 2. Vehicle and odometer

- [x] 2.1 Implement vehicle registration (EV only, optional VIN and rated capacity, distance unit km/miles defaulting to km) with validation; verify tests for success, missing-field rejection and unsupported powertrain rejection
- [x] 2.1a Implement vehicle edit, and sold/retired status with date and optional final reading, blocking new records after that date unless reactivated; verify tests for each, and that history stays readable and exportable
- [x] 2.1b Enforce one distance unit per vehicle, locked once distance data exists, with unit-aware labels on derived values; verify tests for lock, pre-data change and a kWh/100 km label
- [x] 2.2 Implement odometer readings in the vehicle's unit with an optional SOC (0-100) and ordered history; verify tests for ordering and an out-of-range SOC
- [x] 2.2a Add readings from charging sessions and service records into the history tagged by origin, kept in sync with the origin record; verify an edit to the service odometer updates the reading with no duplicate
- [x] 2.2b Implement correction and removal of manual readings, with origin-owned readings editable only via their record; verify tests for both paths
- [x] 2.3 Implement the neighbour-by-timestamp ordering check with warning and confirmation; verify tests for a lower value, a valid back-fill between neighbours and a value above the following reading
- [x] 2.3a Implement the implausible-jump warning with a configurable per-day ceiling, checked against both neighbours; verify tests for an extra digit, a long road trip and a warned-then-confirmed reading

## 3. Charging sessions

- [x] 3.1 Implement charging session storage with required category and AC/DC type (plus the fields in 3.3) and optional details, creating its odometer reading with `upsertOriginReading` (origin "charging_session", start time as timestamp) in the same transaction and rejecting records dated after a sold or retired vehicle's closing date with `assertAcceptsRecordDated`; verify tests for minimal entry, rejection of missing required fields, the linked reading and a closed vehicle
- [x] 3.2 Implement SOC range validation and absent-not-zero handling; verify tests for out-of-range SOC and null cost
- [x] 3.2a Implement the end-below-start SOC warning with confirmation; verify tests for end below start, end equal to start and only one value entered
- [x] 3.3 Implement required charger-side and battery-side energy on every session with the battery-above-charger warning (default 2% tolerance); verify tests for a missing figure, a plausible loss and a warned-then-confirmed session
- [x] 3.3a Implement named charging sources (prefilled category and type, create-on-the-fly, rename, suggestions) and sessions with no source; verify tests for each path
- [x] 3.3b Allow a session without energy into the battery for cars that show only a battery percentage: work it out from the levels and rated capacity, mark it, exclude it from the capacity estimate and charging efficiency, add the charger-energy-per-1% indicator, and update the form, home tile, insights, agent tools and exports; verify tests for the derived, measured, rejected and warned cases and for the analytics exclusions
- [x] 3.4 Implement session listing for one vehicle with date, named source, category and type filters; verify filter tests
- [x] 3.5 Implement session edit and delete, re-running validations and updating the linked odometer reading and dependent analytics; verify tests for correcting energy, correcting the odometer and deleting a session
- [x] 3.6 Implement the likely-duplicate warning with start-time and energy tolerances; verify tests for a duplicate, two genuine sessions and a confirmed duplicate

## 4. Service records, key/values and attachments

- [x] 4.1 Implement service records with required date, odometer and provider (with provider-name suggestions), optional visit SOC and free-text notes, adding the odometer (with its SOC) to history with `upsertOriginReading` (origin "service") in the same transaction, and rejecting records dated after a sold or retired vehicle's closing date with `assertAcceptsRecordDated`; verify tests for creation, a missing provider, an out-of-range SOC, the history reading and a closed vehicle
- [x] 4.2 Implement key/value pairs with unit, preserved original text and numeric value, plus change history; verify tests for numeric, non-numeric and corrected values
- [x] 4.2a Implement one-or-more required work types per record from a managed, owner-extensible list with name suggestions; verify tests for a two-work-type visit, a missing work type and adding a new work type
- [x] 4.3 Implement key suggestion from existing keys; verify a test returns matching keys
- [x] 4.3a Implement job number, advisor, technician and the report-VIN check; verify tests for the mismatch warning and for a vehicle with no VIN
- [x] 4.3b Implement group label and before/after phase on key/values; verify a test records and lists an alignment set with both phases
- [x] 4.4 Implement attachment storage on disk with checksum, metadata in the database, and limits (PDF, JPEG, PNG, HEIC, up to 20 MB each); verify an upload returns a byte-identical download and unsupported files are rejected
- [x] 4.5 Implement linking a key/value pair to its source attachment; verify a test opens the linked attachment from a pair
- [x] 4.6 Implement optional service cost with currency, where zero is a free service and absent is not recorded; verify tests for paid, free and absent
- [x] 4.7 Implement service record deletion removing its history reading, its key/values and its work-type entries, with a choice to delete or keep attachments; verify tests for each path (the due-item removal and restoration of the earlier due item are verified in 4b.1, since due items are derived from the work-type entries removed here)
- [x] 4.8 Implement the likely-duplicate service warning (job number and date, or date, provider and odometer); verify tests for a duplicate, a no-job-number match and two genuine visits

## 4b. Service due

- [x] 4b.1 Implement next-due odometer and date per work type on a service record and superseding by the latest visit that includes that work type and has a next-due value; verify tests for a newer visit replacing a due item, another work type staying untouched, a visit with no next-due value, and deleting the record that held the current due item restoring the earlier one (service-records spec, "Earlier due item restored")
- [x] 4b.2 Implement due status (upcoming, due soon, overdue) stating which value decided it and flagging a stale odometer; verify tests for distance, date and stale cases
- [x] 4b.2a Implement the configurable due-soon window (defaults 1,000 distance units / 30 days); verify tests for the distance window, the time window and a changed setting
- [x] 4b.2b Implement the labelled time-to-due-distance estimate from recent average daily distance with a minimum-readings guard; verify tests for a normal case, too few readings and the earlier-of-two rule
- [x] 4b.3 Implement the due list read model for the home screen: current due items ordered by urgency, superseded ones listed separately, and the overdue/due-soon badge count; verify with fixtures for badge, no-badge and ordering cases (rendering it is task 7.1a)

## 5. Metrics and measurements

- [x] 5.1 Implement metric definitions (unit, kind, preferred axis, optional lower and upper limits) as data; verify adding a metric needs no schema change and limits in the wrong order are rejected
- [x] 5.1a Add built-in starter metrics (12V voltage, pack voltage, min and max cell voltage) with key-name and alias matching; verify a matching service key creates a measurement and an unmatched key stays a plain key/value
- [x] 5.1b Expose the computed analytics as read-only built-in derived metrics for the chart view; verify recording to a derived metric is rejected and its history is chartable
- [x] 5.2 Implement measurements with source, method, optional links and phase, rejecting a unit that differs from the metric's; verify absent readings are not read as zero and a mV-for-V entry is rejected
- [x] 5.3 Implement promotion of a key to a metric with skip reporting for non-numeric values and phase carry-over; verify a test promotes three numeric values, reports skipped ones and keeps phases
- [x] 5.3a Make promoted keys convert on every save and stay one record with their measurement; verify a new service creates a measurement and an edit updates it with no duplicate
- [x] 5.4 Support measurement context (rest state, SOC, temperature); verify a test stores and returns the context
- [x] 5.5 Implement the weekly check entry (odometer plus optional SOC, 12V and pack voltage) with the odometer checks applied; verify tests for a full entry, odometer only and a warned reading
- [x] 5.6 Implement correcting and deleting measurements with value history and linked-measurement protection; verify tests for a correction and a blocked delete

## 6. Analytics

- [x] 6.1 Implement window efficiency (kWh/100 distance units) reported battery-side and charger-side, with no output for windows missing an odometer end; verify against hand-computed examples
- [x] 6.1a Implement windows between consecutive readings with boundary SOC taken from the record that created each reading and boundary sessions excluded from "charged within"; verify the window-between-two-sessions example (14 kWh/100 km) and that a boundary session counts only toward the next window
- [x] 6.1b Implement the stored-energy correction (SOC times battery capacity from the median of the last 5 qualifying estimates, else rated capacity), charger-side scaling by in-window charging loss (else the vehicle's median charging efficiency) and the "uncorrected" label; verify the 400 km worked example (15.5 and about 16.3), a missing-SOC case, a no-capacity case and a no-sessions-in-window case
- [x] 6.1c Implement the minimum window distance (default 50) with merging of shorter windows; verify a 20 + 60 merge
- [x] 6.2 Implement the battery capacity estimate from battery-side energy and SOC change with a minimum SOC change (default 30 points) and a share-of-rated-capacity figure; verify examples including an excluded small top-up, AC and DC sessions in one series and the 97% case
- [x] 6.2a Implement per-session charging efficiency with separate AC and DC series; verify a hand-computed example
- [x] 6.3 Implement derived average power and the average/peak power trends by charging type, showing each session's SOC window; verify a hand-computed example and an absent-peak case
- [x] 6.3a Implement cell voltage spread with the SOC shown and a not-comparable marker beyond a tolerance (default 10 points); verify examples including a missing min or max
- [x] 6.4 Implement cost totals and cost per km that skip sessions without cost and report how many were skipped; verify with mixed data
- [x] 6.4a Implement maintenance cost totals that count free services and exclude services with no cost, reporting both counts; verify with a mixed set
- [x] 6.4b Implement total running cost per distance unit with a statement of what it includes and a count of records without cost; verify with a mixed set
- [x] 6.4c Implement the monthly breakdown table with absent values shown as absent; verify a six-month fixture including an empty month
- [x] 6.5 Verify a corrected charging session changes dependent analytics (test), confirming derived values are computed
- [x] 6.6 Register each computed analytic as a derived metric source through `registerDerivedSource` (energy efficiency battery- and charger-side, battery capacity estimate, charging efficiency AC and DC, average and peak charging power AC and DC, cell voltage spread) so its history is chartable like any metric; verify each derived metric's history returns its computed points and updates when an underlying record is corrected

## 7. Trend charts and web UI

- [x] 7.0 Implement the web adapter: HTTP endpoints for the UI over the application layer with consistent error and warning-confirmation responses, a server entry point bound to localhost, and the front-end build served by it; verify with HTTP-level tests and a production build served by the server
- [x] 7.1 Build the app shell, first-run vehicle setup, and the weekly check and charging session forms (laptop-first, usable on a phone) with the confirm-warnings flow; verify each can be completed on a laptop-sized and a phone-sized viewport
- [x] 7.1b Build the odometer entry and the service record form (work types, key/values, attachments, next-due values); verify each can be completed on a laptop-sized and a phone-sized viewport
- [x] 7.1c Build the settings screen for the configurable thresholds; verify a changed value is saved and an invalid one is refused with its reason
- [x] 7.1a Render the due list and the overdue/due-soon badge on the vehicle home screen from the due list read model (4b.3), showing status, remaining distance or time, the value that decided it and the labelled estimate; verify with fixtures for badge, no-badge and ordering in the browser
- [x] 7.2 Build the per-metric trend chart with odometer/time toggle, gaps as gaps, lower/upper limit lines, before/after phase handling (after by default) and source filtering; verify with fixture data in the browser
- [x] 7.2a Add optional smoothing (rolling median) with raw points kept visible, date range selection and empty states; verify with fixtures for dense, sparse and empty metrics
- [x] 7.2b Add overlaying metrics of the same unit and the context filter with a hidden-points count; verify four-tyre overlay, a refused mixed-unit overlay and a 12V at-rest filter
- [x] 7.2c Add the evidence-behind-a-point panel (source, method, links to record and attachment) and the table view; verify a point opens its service record and attachment and the table matches the chart
- [x] 7.3 Implement guarded projection (default 4 points, configurable, linear fit) with an insufficient-data message; verify both states with fixtures
- [x] 7.4 Build analytics views for efficiency (with corrected/uncorrected labels), capacity estimate (labelled as an estimate), charging efficiency, charging power trends, cell voltage spread, cost reports and the monthly breakdown; verify labels state which energy figure each uses
- [x] 7.5 Document UI usage in docs/usage.md and verify the steps work against a fresh install

## 8. Agent interface

- [x] 8.1 Implement MCP tools for the weekly check, charging sessions and service records (work types, key/values, notes, next-due) through the shared application layer, with no generic table access; verify the same validation errors as the web UI
- [x] 8.1a Implement MCP tools for correcting and deleting records and for attaching a file to a service record within the web limits; verify tests for each tool and a refused unsupported file
- [x] 8.2 Implement name lookup tools for keys, metrics, charging sources, work types and providers; verify a lookup returns existing matches
- [x] 8.3 Implement the warn-then-explicit-confirm flow for validation warnings, with re-validation of a changed payload, and the preview for inferred values; verify nothing is stored before confirmation and a changed payload can warn again
- [x] 8.3a Implement a what-is-due MCP tool; verify it returns current due items with status and deciding value
- [x] 8.3b Implement explicit confirmation showing what would change for agent deletions and corrections; verify a delete is not performed without confirmation
- [x] 8.4 Implement query tools for recent records, trends and analytics with the energy figure used, corrected/uncorrected status and omissions, with bounded, paged results; verify output fields and a paging case
- [x] 8.5 Implement authentication and the three access levels (read-only default, write without delete, full); verify refused calls without credentials, in read-only mode and a delete at the write-without-delete level
- [x] 8.5a Implement the audit of agent changes (time, tool, previous and new values) and the owner's list of them; verify a correction by an agent appears with its previous value
- [x] 8.6 Document the MCP tools, access levels and setup in docs/agent.md and verify an agent session records and retrieves a charge as documented

## 9. Data portability

- [x] 9.1 Implement a documented, database-independent full export (every record type, history, audit trail, configuration including the settings store's changed values, schema version, attachment files, no secrets); verify it contains every record type, the changed settings and no credentials
- [x] 9.1a Implement the CSV export for sessions, service records, readings and measurements; verify one file per type with headers
- [x] 9.2 Implement import with full validation before storing and a report of failing records; verify a file with one bad record stores nothing until a choice is made
- [x] 9.2a Implement reject-all as the default on validation failure; verify nothing is imported and existing data is unchanged
- [x] 9.2b Implement the skip-invalid-records option with dependent skipping (session and its reading; service record with its key/values, measurements, due items, reading and attachments; vehicle with everything it owns; altered attachment with link clearing) and a saved report; verify each cascade case and the report contents
- [x] 9.2c Verify the round trip: an export imported into an empty installation reproduces data, history, provenance and attachments
- [x] 9.2d Implement schema-version handling on import (migrate older, refuse newer); verify both cases
- [x] 9.3 Implement backup and restore covering database and attachments; verify a restore to a clean install matches the original
- [x] 9.3a Implement scheduled automatic backups with retention and verification by restoring to a temporary location; verify retention and a failed-verification report
- [x] 9.3b Implement safe restore (confirmation, safety copy of current state, all-or-nothing); verify a restore over existing data and a damaged backup
- [x] 9.4 Implement the integrity check covering the database, attachment checksums and orphaned or inconsistent records, reporting only; verify it reports a missing file, an altered file and a planted orphan
- [x] 9.4a Implement permanent vehicle deletion with an export offer and typed-name confirmation; verify the vehicle, its records and its attachment files are all removed
- [x] 9.5 Document backup, restore, import modes and the move-to-another-database procedure in docs/portability.md and verify the documented steps run as written

## 10. Real-data validation

- [ ] 10.1 Enter a few recent sessions with both energy figures and SOC, and check that the capacity estimate lands near the rated capacity; record any systematic offset in design.md _(Not done when this change was archived (not done; needs a vehicle that reports battery-side energy, which the first owner's car does not); tracked in https://github.com/ayeshLK/vehicle-logbook/issues/12.)_
- [ ] 10.2 Enter the owner's real vehicle, recent charging sessions, weekly odometer readings and the latest garage report; verify the charts and analytics render and note which garage metrics were actually present _(Not done when this change was archived (not done as a recorded check); tracked in https://github.com/ayeshLK/vehicle-logbook/issues/13.)_
- [ ] 10.3 Tune every default listed in design decision 10 on the real data (jump ceiling, duplicate tolerances, SOC and energy tolerances, minimum windows and estimates, due-soon and stale thresholds); verify the chosen values and reasons are recorded in design.md and the settings store (A synthetic sensitivity check exists, see docs/sensitivity.md; it shows which settings matter but cannot replace tuning on real data.) _(Not done when this change was archived (not done); tracked in https://github.com/ayeshLK/vehicle-logbook/issues/14.)_
