# Tasks

## 1. Core: one transaction for a visit and its readings

- [x] 1.1 Move the bodies of the reading operations (add, update, remove) into functions that run inside a unit of work they are given, keeping the public operations' behaviour identical by wrapping them in their own; verify the existing core and agent tests pass without being changed
- [x] 1.2 Add a core operation that takes a visit's changed fields plus readings to change, add and remove, runs the existing checks first, answers needs-confirmation before writing anything, and then applies everything in one unit of work; verify tests for: a visit field and a reading changed together; a changed reading's previous value kept in its history; a reading added and one removed; a warning (odometer below an earlier reading) giving needs-confirmation with nothing changed, and accepted with confirmation; a refused reading change leaving the visit's fields and every reading unchanged; a visit not flagged as a duplicate of itself; the visit's odometer history entry and its due items following a changed odometer or next-due value; attached documents and reading-to-document links unchanged; and an edit with no changes adding no history entry

## 2. API: save an edit

- [x] 2.1 Add `PATCH /api/service-records/:id` (with `?confirm=true`) answering like recording: 200 stored, 409 needs confirmation with the warnings, 422 invalid with the field messages, 404 unknown visit; verify route tests for each answer, that a 409 changes nothing, and that the existing service-record routes and the agent's correction tool are unaffected

## 3. Screens: edit a visit

- [x] 3.1 Add the helper that fills the form from a saved visit (reading ids included) and turns the form back into the minimal set of changes (changed fields, and changed, added and removed readings); verify tests of its output for: no change giving an empty change set, a changed field, a changed reading, an added reading, a removed reading, and changed work types with their next-due values
- [x] 3.2 Give the service form an edit mode: starts from the saved values, titled as an edit, "Save changes", no documents section, the warnings step and field messages as in recording, and a saved view that returns to the Service screen; verify `npm run typecheck:web` and `npm run build:web` pass
- [x] 3.3 Add an Edit action on each visit in the Service screen and the address `#/service/<id>/edit`; verify in a real browser against sample data that Edit opens the form with the saved values, a changed cost saves and shows on the visit, a reload of the edit address keeps working, and leaving without saving changes nothing
- [x] 3.4 Verify in a real browser the remaining spec scenarios: a warning on a lowered odometer (nothing saved until confirmed), an invalid value showing its message beside the field, a changed, an added and a removed reading, the odometer entry and due items following, and the layout on a laptop-width and a phone-width window; confirm a reading's previous value is kept in the history by reading it back through the core or the API, since the screen does not show it

## 4. Documentation

- [x] 4.1 Update `docs/usage.md` to describe editing a visit from the Service screen (what can be changed, that documents cannot be added or removed there yet, and that deleting a visit is not available from the screens); verify by following the described steps on sample data

## 5. Final checks

- [ ] 5.1 Run the full test suite, both type checks, the licence check and `openspec validate edit-service-record-in-ui --strict`, and verify all pass

## Workflow follow-up

- Open a pull request, merge it and archive the change, which adds the new requirements to the `service-records` specification.
- Later, separate changes: audit changes made from the screens (this edit included), delete a visit from the screens, edit charges and weekly checks, show a reading's history, and add or remove documents while editing.
