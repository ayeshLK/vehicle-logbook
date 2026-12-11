# Design

## Context

The core already corrects a saved charge: `charging.update(id, patch)` runs every check again, answers needs-confirmation before writing, keeps the linked odometer reading and the derived figures in step, and runs in one transaction. The charge has no sub-records (unlike a service visit and its readings), so nothing needs combining. Only the agent reaches that operation: the web API can list and record charges but has no route to fetch one or to edit one, and no screen lists more than the five most recent charges (Home's "Recent charges"). The charge form saves a new charge only.

How the energy into the battery was determined matters. A car that shows only a percentage has its battery energy worked out from the start and end levels and the rated capacity, and the session says so (`from_battery_level`); a figure the owner types is `measured`. The core already keeps that straight on update: a number makes it measured, `null` works it out again, and changing a level of a worked-out session works it out again. See `proposal.md` for the motivation and scope.

## Goals / Non-Goals

**Goals:**
- Find any charge, not only the last five, and correct it from the screens with the checks logging has.
- Never change how the battery energy was determined by accident, which is the real risk for a percentage-only car.
- Reuse the existing core update and the existing form.

**Non-Goals:**
- Deleting a charge from the screens, filters on the Charges screen, editing weekly checks, a top-level menu entry or shortcut, and auditing screen changes. Separate changes.
- Any change to the stored data shape, to the core's update, or to how the agent corrects charges.

## Decisions

**D1. The existing core update serves a new route; no new core operation.** `PATCH /api/charging-sessions/:id` (with `?confirm=true` to accept warnings) calls it directly and answers like recording does: `200` stored (not `201`, since nothing is created), `409` with the warnings and nothing changed, `422` with the field messages, `404` for an unknown charge. `GET /api/charging-sessions/:id` returns one charge so the edit screen can load it. *Alternative:* a combined operation as for the service visit; unnecessary because a charge has no sub-records.

**D2. The Charges screen is reached by links, not a top-level menu entry.** It lives at `#/charges`, with the edit form at `#/charges/<id>/edit`. Home's "Recent charges" gets a "See all charges" link and the "Log a charge" screen links to it. The main navigation already holds six entries and scrolls on a phone, so a seventh is not added here. *Alternative:* a "Charges" menu entry like "Service"; revisit if the links prove hard to find.

**D3. The list is the existing one, shown a page at a time in the browser.** The existing list route returns a vehicle's charges newest first (Home already takes its first five). The screen shows 25 at a time with "Show more". There is no server-side paging because a personal logbook has hundreds of charges, not millions, and no filters yet although the route supports them.

**D4. The edit reuses the charge form.** Given a saved charge, the form starts from its values, titled as an edit, offering "Save changes" and "Cancel", with the same warnings step and field messages. A pure helper (kept free of React so it can be tested alone) fills the form from the charge and turns the form back into the minimal set of changes, as the service edit does: only changed fields are sent, and text typed into a number box that is not a number is sent as typed so the server refuses it instead of reading `null` as "clear".

**D5. The battery-energy box carries the basis.** For a worked-out charge the box starts empty and a note says the energy was worked out from the battery levels; for a measured charge it is filled in kWh. What is sent: a typed number that differs from the saved measured value sends that number (which the core records as measured); emptying the box of a measured charge sends `null` (the core works it out from the levels, or refuses with a message beside the field if the levels are missing); an untouched box sends nothing, so a worked-out charge stays worked out. Changing a level of a worked-out charge needs no special handling, because the core already works the energy out again. *Alternative:* pre-filling the worked-out figure; rejected because saving any edit would then silently turn it into a measured one.

**D6. Times are compared at the form's own precision.** A charge's start is stored as an ISO time in UTC; the form shows it in local time to the minute through the same date-time input as logging. The start is sent only when the box differs from what the saved time shows, so a saved time that has seconds, or any difference in formatting, is never read as a change. Two small helpers, `isoToInput` next to the existing `inputToIso`, convert between the two; they are tested under several time zones, including ones with half-hour and 45-minute offsets.

**D7. Optional values clear to `null`.** The battery levels, peak power, temperature and cost are cleared by emptying their boxes. A cost is entered in whole currency units with its currency, as when logging.

**D8. Naming a source in an edit behaves as when logging.** A new name creates a named source; emptying the box sends `null`, so the charge has no named source.

**D9. The screen types are completed.** The web's charge type is missing fields the core returns (peak power, temperature, and the vehicle the charge belongs to); they are added so the form can fill them in, and the edit screen refuses a charge that belongs to a different vehicle from the selected one, as the service edit does.

## Risks / Trade-offs

- **The worked-out/measured handling is the subtle part** → tested at three levels: the helper (each rule in D5), the route (the core's answers for each rule), and in a real browser: the sample data's charges are all worked out, and a measured charge is created on it for the purpose.
- **Editing a charge's odometer can move it between other readings** → the core's checks already compare with both neighbours and are tested; this change adds a browser check of a warning on an edit.
- **A long list on a phone** → rows are compact and the screen shows 25 at a time; checked at a phone width.
- **Time zones** → comparing at the form's precision (D6), unit tests run under five zones, and a browser check against a sample charge's displayed time.
- **No audit entry for an edit** → accepted for now; the planned change that audits screen changes will cover it.

## Migration Plan

No data migration: the stored shape is unchanged. Ship with the next release; roll back by reverting, which removes two routes, the Charges screen and the form's edit mode.

## Open Questions

- Filters on the Charges screen (the route already supports date range, source, category and type), a menu entry for the screen, and deleting a charge from the screens are for later changes; none alters the requirements here.
