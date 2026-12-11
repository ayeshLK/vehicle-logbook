# Spec Delta

## ADDED Requirements

### Requirement: Charges screen
The system SHALL show every charging session of the selected vehicle on a Charges screen, newest first, each with its date and time, place, type, charger and battery energy, cost and odometer.

#### Scenario: A charge older than the recent five
- **WHEN** the vehicle has more than five sessions and the owner opens the Charges screen
- **THEN** every session can be reached there, including those the Home screen's recent list does not show

#### Scenario: No charges yet
- **WHEN** the vehicle has no sessions and the owner opens the Charges screen
- **THEN** the screen says so and offers to log one

#### Scenario: Reaching the screen
- **WHEN** the owner is on the Home screen or the Log a charge screen
- **THEN** a link leads to the Charges screen

### Requirement: Edit a charge from the Charges screen
The system SHALL let the owner edit a saved charging session from the Charges screen, using the same form as logging a charge, filled with the session's saved values.

#### Scenario: Open an edit
- **WHEN** the owner chooses Edit on a session
- **THEN** the form opens showing that session's saved start time, duration, energy, odometer, category, type, place, battery levels and optional details

#### Scenario: Save a change
- **WHEN** the owner changes the cost and saves
- **THEN** the session shows the new cost and its other values are unchanged

#### Scenario: Leave without saving
- **WHEN** the owner leaves the edit form without saving
- **THEN** the session is unchanged

### Requirement: Only what was changed is saved
The system SHALL save only the values the owner changed in an edit, and SHALL NOT save an edit in which nothing was changed.

#### Scenario: Nothing changed
- **WHEN** the owner saves an edit without changing anything
- **THEN** nothing is saved and the owner is told there is nothing to save

#### Scenario: A value left alone
- **WHEN** the owner changes the odometer and saves
- **THEN** every other value of the session keeps its saved value

#### Scenario: Clearing an optional value
- **WHEN** the owner empties the cost box of a session that has a cost and saves
- **THEN** the session no longer has a cost

### Requirement: Edits are checked like a new charge
The system SHALL apply to an edited charge the same checks and warnings as when logging one, and SHALL NOT save the edit until the owner has confirmed any warning.

#### Scenario: Warning on an edit
- **WHEN** the owner edits the odometer to a value lower than an earlier reading and saves
- **THEN** the system shows the warning and saves nothing until the owner confirms

#### Scenario: Invalid value
- **WHEN** the owner saves an edit with a battery level above 100
- **THEN** the system shows the message beside that field and saves nothing

#### Scenario: Not a duplicate of itself
- **WHEN** the owner saves an edit that leaves the start time and energy unchanged
- **THEN** the session is not flagged as a likely duplicate of itself

### Requirement: Editing keeps how the battery energy was determined
The system SHALL keep the way a session's battery energy was determined: a worked-out figure stays worked out unless the owner enters an energy, and an entered figure becomes measured.

#### Scenario: Worked out from the battery levels
- **WHEN** the owner edits another value of a session whose battery energy was worked out from the battery levels and saves
- **THEN** the battery energy is still worked out from the levels and is not recorded as measured

#### Scenario: A level changed
- **WHEN** the owner changes the end battery level of such a session and saves
- **THEN** the battery energy is worked out again from the new levels

#### Scenario: An energy entered
- **WHEN** the owner types an energy into the battery box of a worked-out session and saves
- **THEN** the session's battery energy is the typed figure and is recorded as measured

#### Scenario: A measured energy cleared
- **WHEN** the owner empties the battery energy box of a measured session that has both battery levels and saves
- **THEN** the battery energy is worked out from the levels

### Requirement: Records that depend on a charge follow an edit
The system SHALL keep the odometer history, the charging efficiency and the capacity estimate in step with an edited charge.

#### Scenario: Odometer history follows
- **WHEN** the owner changes a session's odometer and saves
- **THEN** the odometer history entry created by that session shows the new value

#### Scenario: Efficiency follows
- **WHEN** the owner corrects a session's battery energy and saves
- **THEN** the session's charging efficiency and the figures worked out from it reflect the corrected value
