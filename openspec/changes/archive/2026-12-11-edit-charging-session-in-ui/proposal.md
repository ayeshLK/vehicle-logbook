# Proposal

## Why

A saved charging session cannot be corrected from the screens, and most of them cannot even be seen. The only place charges appear is the Home screen's "Recent charges" tile, which shows the last five, and there is no way to change any of them. The specification already says the owner can edit a charging session, and the application can do it, but only an agent reaches that. Someone who uses only the screens is stuck with a wrong odometer, energy figure or battery level, and a wrong charge skews the efficiency and capacity numbers worked out from it.

## What Changes

- A new **Charges** screen lists every charging session of the selected vehicle, newest first, showing when, where, the type, the charger and battery energy, the cost and the odometer. It is reached from a link on Home's "Recent charges" tile and from the "Log a charge" screen. It shows a limited number at a time with a way to show more.
- Each charge on that screen gets an **Edit** action. It opens the same form used to log a charge, filled with the saved values, with **Save changes** and **Cancel**, at its own address so it survives a reload.
- Only what the owner changed is saved, so an edit cannot overwrite a field they did not touch. Saving with nothing changed is refused with a message.
- The same checks and warnings as logging a charge apply, and nothing is saved until the owner has accepted a warning. A message about a value appears beside that value.
- How the energy into the battery was determined is kept. A charge whose energy was worked out from the battery percentages stays that way unless the owner types an energy figure; changing a percentage works it out again; clearing a measured figure works it out from the percentages.
- The odometer history, the efficiency and the capacity estimate follow a corrected charge automatically.
- Two small routes serve the screens: one to fetch a single charge and one to save an edit, which answers the way logging a charge does (stored, needs confirmation, invalid, not found).

Out of scope: deleting a charge from the screens, filters on the Charges screen (the API already supports them), editing weekly checks, auditing screen changes (planned as its own change, which will cover this edit), and a keyboard shortcut or top-level menu entry for the Charges screen.

## Capabilities

### New Capabilities
<!-- None. -->

### Modified Capabilities
- `charging-sessions`: adds requirements that the screens list a vehicle's charges and let the owner edit one, with the same checks as logging, with the way the battery energy was determined preserved, and with dependent records following. The existing "Correct or remove a session", "Retrieve and filter sessions" and duplicate-warning requirements are unchanged.

## Impact

- **Web interface:** a new Charges screen, an Edit mode in the charge form, a link on Home's "Recent charges" and on "Log a charge".
- **Web API:** two new routes (fetch one charge, save an edit). The existing list and record routes and the agent's tools are unchanged.
- **Application core:** none expected. Its existing update already runs the checks in one transaction and keeps the odometer reading in step; the edit reuses it as it is.
- **Data:** no change to the stored shape.
- **Documentation:** the usage guide's description of the charge screens.
