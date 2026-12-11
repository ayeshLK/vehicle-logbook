# charging-sessions Specification

## Purpose

Defines EV charging sessions as a first-class record, capturing the energy, cost, rate and state of charge needed for cost, efficiency and battery capacity analytics.

## Requirements

### Requirement: Record a charging session
The system SHALL store a charging session for a vehicle with start time, duration, charger-side energy (kWh), the energy into the battery (kWh), odometer reading, charging category (home or public) and charging type (AC or DC), and MAY link it to a named charging source.

#### Scenario: Complete session
- **WHEN** the owner records a public DC session with start time, 45 minutes, 38.5 kWh charger-side, 37.9 kWh battery-side and odometer 12,430
- **THEN** the session is stored and linked to the vehicle

#### Scenario: Required fields
- **WHEN** the owner submits a session without the charger-side energy, odometer reading, charging category or charging type
- **THEN** the system rejects it and reports the missing fields



#### Scenario: Odometer joins the history
- **WHEN** a session is stored with an odometer reading
- **THEN** the reading is added to the vehicle's odometer history tagged "charging session" with the session's start time as its timestamp, and is subject to the same ordering and jump checks as a manual reading

### Requirement: Energy into the battery may be worked out
The system SHALL accept a session without the energy into the battery when the state of charge before and after are given, working the energy out as the change in state of charge times the vehicle's rated capacity, and SHALL record whether each session's figure was read from the vehicle or worked out.

#### Scenario: Only the battery percentage is available
- **WHEN** the owner records 30.5 kWh charger-side and a battery level of 32% before and 85% after, with no energy into the battery, for a vehicle with a rated capacity of 60.5 kWh
- **THEN** the session is stored with about 32.1 kWh into the battery, marked as worked out from the battery levels

#### Scenario: Energy into the battery given
- **WHEN** the owner gives the energy into the battery as well as the battery levels
- **THEN** the given figure is stored and the session is marked as read from the vehicle

#### Scenario: Cannot be worked out
- **WHEN** the energy into the battery is not given and either battery level is missing, the level did not rise, or the vehicle has no rated capacity
- **THEN** the system rejects the session and says which of these is missing

#### Scenario: Correct a worked-out session
- **WHEN** the owner changes the battery levels of a session whose energy was worked out
- **THEN** the energy is worked out again, and giving an energy figure instead marks the session as read from the vehicle

### Requirement: Optional session details
The system SHALL accept optional cost with currency, peak charging power, start and end state of charge (percent as shown by the vehicle) and temperature. Average charging power SHALL be derived from charger-side energy and duration rather than entered.

#### Scenario: Minimal entry
- **WHEN** the owner records only the required fields
- **THEN** the session is stored without the optional details

#### Scenario: Missing is not zero
- **WHEN** a session has no cost or no state of charge
- **THEN** the system stores them as absent and SHALL NOT treat them as zero in any calculation

### Requirement: Named charging sources
The system SHALL allow named charging sources (for example "Home wallbox" or "Network X") with a category and an optional default charging type, and SHALL prefill a session's category and type from the chosen source while allowing the owner to override them.

#### Scenario: Choose a source
- **WHEN** the owner selects the source "Home wallbox" (home, AC) for a new session
- **THEN** the session's category is prefilled as home and its type as AC

#### Scenario: Create a source while recording
- **WHEN** the owner enters a source name that does not exist yet while recording a session
- **THEN** the source is created from the session's category and type and linked to it, with no separate setup step

#### Scenario: Session without a named source
- **WHEN** the owner records a session at a charger that has no named source
- **THEN** the session is stored with its category and type and no source link

#### Scenario: Rename a source
- **WHEN** the owner renames a source
- **THEN** all sessions linked to it show the new name

#### Scenario: Existing names suggested
- **WHEN** the owner starts typing a source name
- **THEN** matching existing sources are suggested

### Requirement: Validate state of charge
The system SHALL require state of charge values to be between 0 and 100 percent.

#### Scenario: Out-of-range value
- **WHEN** the owner enters an end state of charge of 110
- **THEN** the system rejects the entry

### Requirement: Validate state of charge order
The system SHALL warn when a session's end state of charge is lower than its start state of charge and SHALL require confirmation before storing it.

#### Scenario: End below start
- **WHEN** the owner enters start 80% and end 25%
- **THEN** the system warns that the charge appears to have reduced the state of charge and requires confirmation

#### Scenario: End equal to start
- **WHEN** the owner enters start 60% and end 60%
- **THEN** the session is stored, and it is excluded from the capacity estimate because there is no SOC change

#### Scenario: Only one value entered
- **WHEN** only the start or only the end state of charge is entered
- **THEN** the session is stored without the order check and without a capacity estimate contribution

### Requirement: Correct or remove a session
The system SHALL allow the owner to edit or delete a charging session, SHALL re-run its validations on edit, and SHALL update dependent analytics and the linked odometer history reading.

#### Scenario: Correct the energy
- **WHEN** the owner changes the battery-side energy of a stored session
- **THEN** the session, its charging efficiency and the capacity estimate reflect the corrected value

#### Scenario: Correct the odometer
- **WHEN** the owner changes the odometer on a session
- **THEN** the linked odometer history reading changes with it, and the ordering and jump checks run again

#### Scenario: Delete a session
- **WHEN** the owner deletes a session
- **THEN** the session and the odometer history reading it created are removed, and dependent analytics no longer include it

### Requirement: Warn on likely duplicate sessions
The system SHALL warn when a new session for the same vehicle has a start time within a tolerance (default 30 minutes) of an existing session and a charger-side energy within a tolerance (default 2%), and SHALL require confirmation before storing it.

#### Scenario: Same charge entered twice
- **WHEN** the owner enters a session starting at 18:05 with 38.5 kWh charger-side and an existing session starts at 18:00 with 38.5 kWh charger-side
- **THEN** the system warns of a likely duplicate and requires confirmation

#### Scenario: Two genuine sessions
- **WHEN** a new session starts several hours after an existing one
- **THEN** no duplicate warning is shown

#### Scenario: Confirmed anyway
- **WHEN** the owner confirms a warned session
- **THEN** it is stored as a separate session

### Requirement: Keep both energy figures consistent
The system SHALL store charger-side energy and the energy into the battery as separate figures on every session and SHALL warn when a figure read from the vehicle exceeds charger-side energy by more than a tolerance (default 2%), requiring confirmation before storing.

#### Scenario: Battery-side above charger-side
- **WHEN** the owner enters 38.5 kWh charger-side and 42.0 kWh battery-side
- **THEN** the system warns that the battery cannot receive more than the charger delivered and requires confirmation

#### Scenario: Plausible losses
- **WHEN** battery-side energy is below charger-side energy
- **THEN** the session is stored without a warning and its charging loss is available to analytics

#### Scenario: Zero is not missing
- **WHEN** the charger-side energy is absent
- **THEN** the session is rejected, and a value of zero is only accepted if entered explicitly

### Requirement: Check worked-out energy more loosely
The system SHALL warn about energy worked out from battery levels only on a clear mismatch with the charger-side energy (more than 15% above it, or under 60% of it), because that figure carries the rounding of the displayed percentage and any gap between rated and real capacity.

#### Scenario: Worked-out energy slightly above the charger's
- **WHEN** the energy worked out from the battery levels is 30.25 kWh and the charger delivered 30 kWh
- **THEN** the session is stored without a warning

#### Scenario: Worked-out energy clearly off
- **WHEN** the battery levels imply 42 kWh and the charger delivered 20 kWh, or 6 kWh against 40 kWh
- **THEN** the system warns and requires confirmation before storing

### Requirement: Retrieve and filter sessions
The system SHALL list sessions for a single vehicle, filterable by date range, named source, category and type. Retrieval and filtering SHALL always operate within one vehicle; a combined view across vehicles is out of scope for now.

#### Scenario: Filter by named source
- **WHEN** the owner filters sessions by "Home wallbox"
- **THEN** only sessions linked to that source are returned

#### Scenario: Filter by type
- **WHEN** the owner filters sessions by "DC"
- **THEN** only DC sessions are returned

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
