## 1. Core

- [ ] 1.1 Add the pure `latestBatteryLevel(readings, sessions)` in the core (a reading's level at its time, a charge's end level at start plus duration, newest wins, a tie goes to the reading, nothing when no level exists) with unit tests for each scenario, including a charge with no levels and a charge edited to a new level
- [ ] 1.2 Add `app.odometer.latestBatteryLevel(vehicleId)` and test it against a real database: a charge newer than a check, a check newer than a charge, no levels, and the analytics output being identical with and without the charge's levels read this way

## 2. Interfaces

- [ ] 2.1 Use it in the Home route and the vehicle cards in place of the web adapter's own `latestSoc`, keeping the fields the screens read and adding the source; extend the web tests for both routes
- [ ] 2.2 Add `latestBatteryLevel` to the result of `list_odometer_readings` and test it, including that an agent and the screen agree

## 3. Verify and document

- [ ] 3.1 Check in a real browser on the sample data: log a charge with a level after newer than the last check and see the tile and its "as of" change; edit the charge's level and see the tile follow; a weekly check newer than the charge wins
- [ ] 3.2 Update the usage guide's description of the Battery tile (where the level comes from, and that the time shown is when the newest check or charge ended)
- [ ] 3.3 Run the full test suite, both type checks, both builds, the licence check and `openspec validate latest-battery-level-from-charges --strict`, and verify all pass
