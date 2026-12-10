# Tasks

## 1. API: fetch one charge and save an edit

- [x] 1.1 Add `GET /api/charging-sessions/:id` and `PATCH /api/charging-sessions/:id` (with `?confirm=true`) using the existing core operations, answering 200 stored, 409 with the warnings and nothing changed, 422 with the field messages, 404 for an unknown charge; verify route tests for each answer, that a 409 changes nothing, that editing another value of a worked-out charge keeps it worked out, that changing an end level works the energy out again, that a typed energy makes it measured, that `null` works it out from the levels (and answers 422 beside the field when the levels are missing), and that the existing charging routes and the agent's correction tool are unaffected

## 2. Screens: the helper that turns a charge form into an edit

- [x] 2.1 Add `isoToInput` next to `inputToIso`, add the missing fields (peak power, temperature, vehicle) to the web's charge type, and add the pure helper that fills the form from a saved charge and turns the form back into only what changed; verify tests of its output for: no change giving an empty change set, a changed odometer alone, a start time compared as an instant, each battery-energy rule (worked-out box untouched, number typed over a worked-out charge, measured box emptied, measured value changed), an optional value cleared, a changed and a cleared cost, a cleared source name, and text in a number box kept as typed

## 3. Screens: edit a charge

- [x] 3.1 Give the charge form an edit mode: starts from the saved values, titled as an edit, "Save changes" and "Cancel", the note for a worked-out battery energy, the warnings step and field messages as in logging, and a saved view that returns to the Charges screen; verify `npm run typecheck:web` and `npm run build:web` pass
- [x] 3.2 Add the Charges screen (every charge newest first, 25 at a time with "Show more", an Edit action on each, an empty state), the addresses `#/charges` and `#/charges/<id>/edit` with a screen that loads the charge, and the links from Home's "Recent charges" and from "Log a charge"; verify in a real browser against sample data that charges older than the recent five can be reached, Edit opens the form with the saved values, a changed cost saves and shows on the list, a reload of the edit address keeps working, saving with no changes is refused with a message, and leaving without saving changes nothing
- [ ] 3.3 Verify in a real browser the remaining spec scenarios: a warning on a lowered odometer (nothing saved until confirmed), an invalid battery level showing its message beside the field, a worked-out charge (all of the sample data's charges are) staying worked out when another value is edited, working the energy out again when an end level changes, becoming measured when an energy is typed, and a measured charge (created on the sample data for the purpose) working out again when its energy is cleared; the odometer history and the efficiency figures following an edit; the empty state; and the layout on a laptop-width window, a phone-width window and in the light theme

## 4. Documentation

- [ ] 4.1 Update `docs/usage.md` to describe the Charges screen and editing a charge (what can be changed, how the battery energy is kept, that deleting a charge is not available from the screens); verify by following the described steps on sample data

## 5. Final checks

- [ ] 5.1 Run the full test suite, both type checks, both builds, the licence check and `openspec validate edit-charging-session-in-ui --strict`, and verify all pass

## Workflow follow-up

- Open a pull request, merge it and archive the change, which adds the new requirements to the `charging-sessions` specification.
- Later, separate changes: audit changes made from the screens (this edit included), delete a charge from the screens, filters and a menu entry for the Charges screen, and edit weekly checks.
