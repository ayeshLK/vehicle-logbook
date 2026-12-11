# Design

## Context

Home's Battery tile and the vehicle cards read `latestSoc`, a helper in the web adapter that scans the odometer history for the newest reading with a level. The core creates a charge's own odometer reading with no level (`charging.ts`), and the analytics (`efficiency.ts`) already read a charge's levels from the charge: when a charge's reading starts a driving window it uses the charge's end level, and when it ends a window, the start level. The database allows one reading per charge (a unique index on origin and origin id), and the reading's origin is a `CHECK`-constrained list.

## Goals / Non-Goals

**Goals:** the displayed battery level reflects the newest observation of any kind; both entrances agree; no data change.
**Non-Goals:** a battery-level history, a stored level on a charge's reading, any change to the analytics.

## Decisions

**D1. Compute it on read; store nothing.** The latest level is derived from what is already stored. The alternative, a second reading at the end of each charge, was rejected: the analytics already treat a charge's one reading as carrying both levels, so a second would count the level twice, the unique index on origin allows one reading per charge, and the origin `CHECK` would need a table rebuild plus a backfill migration. Computing on read fixes saved and edited charges at once.

**D2. A pure function in the core, and a service method.** `latestBatteryLevel(readings, sessions)` returns `{ percent, at, source: "reading" | "charging_session", originId } | null`. A service method `app.odometer.latestBatteryLevel(vehicleId)` loads both lists and calls it. The web adapter replaces its own `latestSoc` with the method; the field names Home already reads are unchanged, and a `source` is added.

**D3. A charge counts from when it ended.** The level after charging is observed at the end of the charge, so its time is the session's start plus its duration. Ties go to the later time; on an exact tie the reading wins, being a direct observation. A charge with no end level is skipped, as is a reading with none.

**D4. The agent.** `list_odometer_readings` gains a top-level `latestBatteryLevel` (percent, time, source). No new tool: the agent has no tool that returns the vehicle's current state today, and adding one is a separate decision.

**D5. Analytics are not touched.** A test computes efficiency windows and capacity for the same data before and after, and they are identical by construction since nothing stored changes.

## Risks / Trade-offs

- **Two sources can differ** (a check at 71% an hour before a charge ended at 80%) → the later time wins; the tile shows which time it is.
- **A charge's duration is the owner's figure**, so its end time is approximate → the tile shows "as of" to the minute only, as it already does for readings.
