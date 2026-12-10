# Proposal

## Why

A saved service visit cannot be corrected from the screens. The Service screen lists visits and records new ones, but a visit has no edit action, so a wrong odometer, date, cost, next-due value or garage reading stays wrong unless an agent is connected to fix it. The specification already says the system allows editing a service record, and the application can do it, but the only way in is the agent endpoint. Someone who uses only the screens is stuck with their typos, and a wrong visit also skews what is due and the cost totals.

## What Changes

- Each visit on the Service screen gets an **Edit** action. It opens the same form used to record a visit, pre-filled with the saved values, with a **Save changes** button and the same warnings step (nothing is saved until the owner confirms a warning).
- The edit covers the visit's own fields (date, odometer, service station, work types with their next-due values, battery level, notes, job number, advisor, technician, report VIN, cost) and the garage's readings: change a reading's value, unit, group or phase, add a reading, or remove one. A changed value keeps the previous one in the change history, as the spec already requires.
- Saving is **all or nothing**: the visit fields and the reading changes are applied together, or not at all.
- A new route lets the screens save an edit and answers the way recording does: stored, needs confirmation (with the warnings), or invalid (with the field messages).
- The odometer history, what is due and the analytics follow an edit automatically, because they are worked out from the records.
- Documents attached to a visit are left exactly as they are; adding or removing documents is not part of an edit here.

Out of scope: deleting a visit from the screens, editing charges and weekly checks, showing a reading's history on screen, adding documents while editing, and auditing changes made from the screens (planned as its own change, which will cover this edit). These are separate changes.

## Capabilities

### New Capabilities
<!-- None. -->

### Modified Capabilities
- `service-records`: adds requirements that the owner can edit a saved visit and correct its readings from the screens, that an edit is all or nothing, and that the records that depend on a visit follow an edit. The existing "Edit a service record" requirement is unchanged.

## Impact

- **Web interface:** the Service screen (an Edit action on each visit) and the service form (a pre-filled edit mode, including editable reading rows).
- **Web API:** one new route to save an edit. The existing agent tools keep working unchanged.
- **Application core:** one operation that applies a visit change and its reading changes in a single transaction. The checks and warnings it runs are the ones recording and the agent already use.
- **Data:** no change to the stored shape; the reading history that already exists is used.
- **Documentation:** the usage guide's description of the Service screen.
