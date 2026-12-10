# Design

## Context

The core can already correct a saved visit: `serviceRecords.update(id, patch)` re-runs every check, returns the same needs-confirmation warnings as recording, and keeps the linked odometer reading and the due items in step. The garage's readings are corrected by three separate operations, `add`, `update` and `remove`, and `update` records the previous value in a change history. Only the agent endpoint reaches any of this. The web API can create, read and delete a visit but has no route that edits one, and the Service screen shows each visit read-only.

Each of the three reading operations, and the visit update, runs in its own unit of work (transaction). The service form saves a new visit in two steps: the visit, then its documents one at a time, so a failed file never loses the visit. See `proposal.md` for the motivation and scope.

## Goals / Non-Goals

**Goals:**
- Fix a saved visit and its readings from the screens, with the checks and warnings recording has.
- An edit is saved completely or not at all.
- Reuse the existing form and the existing correction logic, so the screens and the agent cannot disagree about the rules.

**Non-Goals:**
- Deleting a visit, editing charges or weekly checks, showing a reading's history on screen, and adding or removing documents while editing.
- Any change to the stored data shape or to how the agent corrects things.

## Decisions

**D1. One core operation applies the visit change and the reading changes in one transaction.** It takes the visit's changed fields plus the readings to change, add and remove, runs the existing checks first, returns the needs-confirmation answer before writing anything, then applies everything in a single unit of work. To make that possible without copying logic, the bodies of the three reading operations are moved into functions that run inside a unit of work they are given; the existing public operations keep their behaviour by wrapping those functions in their own. *Alternatives:* the screen calling the visit update and then each reading operation in turn (a failure part-way leaves a half-saved edit, which the requirement forbids); a route that chains the calls without a shared transaction (the same problem, hidden).

**D2. One route saves an edit and answers like recording does.** `PATCH /api/service-records/:id`, with `?confirm=true` to accept warnings: `200` stored (with any confirmed warnings), `409` needs confirmation (with the warnings), `422` invalid (with the field messages), `404` unknown visit. The screen's existing write helper already understands these answers for recording and for the vehicle edit. The agent's correction tool is not changed.

**D3. The edit reuses the service form.** The form gets an edit mode that is given the saved visit: it starts from its values, titles itself as an edit and offers "Save changes". It is reached from an **Edit** action on each visit in the Service screen, at its own address (`#/service/<id>/edit`) so it survives a reload and can be linked to. The documents section is not shown in edit mode (see Non-Goals).

**D4. The screen sends only what changed.** It compares the form with the values it loaded and sends the changed visit fields and the changed, added and removed readings. This keeps an edit from overwriting a field the owner did not touch (for example one an agent corrected a moment earlier), and means saving an unchanged form changes nothing and adds no history entry. Existing readings carry their id into the form so a change, an addition and a removal can be told apart.

**D5. Work types are sent as the full list when they changed.** The core already treats the list as the new set and keeps next-due values for types that stay; the form fills them in from the saved visit so unchanged types keep their next-due values.

**D6. No audit entry in this change, and no history on screen.** The audit today records only what an agent changed, and its entry is written as a separate step after the change. Auditing changes made from the screens, this edit included, is planned as its own change (`audit-screen-changes`), which will decide where entries are written and shown; this edit does not need to change when that arrives, because it goes through the same core operation. A reading's previous values are stored as the specification requires, and showing them is left for later.

**D7. No locking.** There is one owner, so there is no optimistic locking: the last save wins, softened by D4 (only changed fields are sent).

## Risks / Trade-offs

- **The refactor of the reading operations touches code the agent also uses** → keep the public operations' behaviour identical and prove it with the existing tests, then add tests for the combined operation, including a mid-way refusal that must leave everything unchanged.
- **Editing the odometer can change which neighbours the visit is compared with** → the checks already compare against both neighbours; add tests for an edit that moves a visit between two readings, with and without a warning.
- **The edit form carries more state than the recording form** (ids, removed rows, loaded values) → keep the comparison in one place, covered by tests of its output, and check the screen in a real browser against sample data.
- **A visit edited while the form is open elsewhere is overwritten field by field** → accepted for one owner; D4 limits it to the fields the owner changed.

## Migration Plan

No data migration: the stored shape is unchanged and the reading history already exists. Ship with the next release; roll back by reverting the change, which only removes the route and the screens' Edit action.

## Open Questions

- Showing a reading's previous values on the screen, adding or removing documents during an edit, and deleting a visit from the screens are for later changes; none of them alters the requirements here.
