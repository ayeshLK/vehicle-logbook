# vehicle-odometer Specification

## Purpose

Defines how a vehicle is registered and how its odometer history is recorded, so that distance-based features (reminders, efficiency, trend charts) have a reliable basis.

## Requirements

### Requirement: Register a vehicle
The system SHALL allow the owner to register a vehicle with a name, make, model, year, powertrain type and distance unit (kilometres or miles, defaulting to kilometres), and SHALL accept an optional VIN and an optional rated battery capacity in kWh. Only the powertrain type "EV" (fully electric) SHALL be accepted for now.

#### Scenario: Register an EV
- **WHEN** the owner submits a new vehicle with name, make, model, year and powertrain "EV"
- **THEN** the vehicle is stored and available for recording charging, service and odometer data

#### Scenario: Rated capacity recorded
- **WHEN** the owner registers a vehicle with rated battery capacity 51 kWh
- **THEN** the value is stored and available to capacity analytics

#### Scenario: Missing required field
- **WHEN** the owner submits a vehicle without a name
- **THEN** the system rejects it and reports which field is missing

#### Scenario: Unsupported powertrain
- **WHEN** the owner submits a vehicle with a powertrain other than "EV"
- **THEN** the system rejects it and states that only EV is supported

### Requirement: Edit a vehicle
The system SHALL allow the owner to correct a vehicle's details after registration.

#### Scenario: Correct the model year
- **WHEN** the owner changes the model year of an existing vehicle
- **THEN** the change is stored and the vehicle's records are unaffected

### Requirement: Mark a vehicle sold or retired
The system SHALL allow the owner to mark a vehicle as sold or retired with a date and an optional final odometer reading, and SHALL keep all of its history readable and exportable.

#### Scenario: Mark as sold
- **WHEN** the owner marks a vehicle as sold on a date with a final odometer reading of 61,200 km
- **THEN** the vehicle's status becomes sold, the final reading is added to its odometer history, and its records, charts and exports remain available

#### Scenario: No new records for a sold vehicle
- **WHEN** the owner tries to record a new record of any kind dated after the sold or retired date
- **THEN** the system rejects it, and the owner can reactivate the vehicle to continue

#### Scenario: Active vehicles by default
- **WHEN** the owner opens the vehicle list
- **THEN** active vehicles are shown first and sold or retired vehicles are listed separately

### Requirement: Record odometer readings
The system SHALL store odometer readings per vehicle with a timestamp and a value, in the vehicle's declared distance unit.

#### Scenario: Weekly reading
- **WHEN** the owner records an odometer reading of 12,430 for a vehicle whose unit is kilometres
- **THEN** the reading is stored with the given timestamp and appears in the vehicle's odometer history in kilometres

#### Scenario: Readings listed in order
- **WHEN** the owner views odometer history
- **THEN** readings are shown in chronological order

### Requirement: State of charge on a reading
The system SHALL allow a manual or service odometer reading to carry an optional state of charge (percent, 0 to 100), recorded at the moment of the reading, for use in energy calculations.

#### Scenario: Reading with SOC
- **WHEN** the owner records odometer 12,430 with state of charge 70%
- **THEN** both are stored on the reading

#### Scenario: SOC out of range
- **WHEN** the owner enters a state of charge of 120 on a reading
- **THEN** the system rejects it

### Requirement: Readings from other records join the history
The system SHALL add an odometer value entered on a charging session or a service record to the vehicle's odometer history, tagged with its origin (manual check, charging session, service or vehicle sale/retirement), and SHALL keep it linked to that record. A reading from a charging session SHALL carry the session's start time as its timestamp.

#### Scenario: Service reading appears in history
- **WHEN** the owner records a service at 10,000 km
- **THEN** a reading of 10,000 km tagged "service" appears in the odometer history

#### Scenario: Editing the origin record
- **WHEN** the owner changes the odometer value on that service record
- **THEN** the linked history reading changes with it, and no duplicate reading is left behind

### Requirement: Correct or remove a reading
The system SHALL allow the owner to correct or remove an odometer reading that was entered manually, and SHALL make readings tied to another record editable only through that record.

#### Scenario: Correct a typo
- **WHEN** the owner changes a manual reading from 12,034 to 12,430
- **THEN** the corrected reading is stored and analytics that depend on it use the corrected value

#### Scenario: Reading owned by a service
- **WHEN** the owner tries to delete a reading that belongs to a service record
- **THEN** the system directs the owner to edit that service record instead

### Requirement: Detect out-of-order odometer values
The system SHALL compare a new reading with its neighbouring readings by timestamp, SHALL warn when it is lower than the reading before it or higher than the reading after it, and SHALL NOT silently discard or alter it.

#### Scenario: Reading lower than previous
- **WHEN** the owner records 9,800 dated Jan 15 and the reading on Jan 1 is 10,000
- **THEN** the system warns that it is lower than the earlier reading and requires confirmation before storing it

#### Scenario: Back-filled reading between neighbours
- **WHEN** the owner records 10,600 dated Jan 15 with existing readings of 10,000 on Jan 1 and 11,500 on Feb 1
- **THEN** the reading is stored without a warning, even though a later reading with a higher value already exists

#### Scenario: Higher than the following reading
- **WHEN** the owner back-fills 12,000 dated Jan 15 and the reading on Feb 1 is 11,500
- **THEN** the system warns that it is higher than the later reading and requires confirmation

### Requirement: Detect implausible odometer jumps
The system SHALL warn when the distance implied between a new reading and its neighbouring readings, averaged per day, exceeds a configurable ceiling (default 1,000 distance units per day), and SHALL require confirmation before storing it.

#### Scenario: Extra digit
- **WHEN** the owner records 124,300 seven days after a reading of 12,430
- **THEN** the system warns that the implied distance per day is implausible and requires confirmation

#### Scenario: Long road trip
- **WHEN** the owner records 13,900 seven days after a reading of 12,430
- **THEN** the reading is stored without a warning

#### Scenario: Back-filled jump
- **WHEN** a back-filled reading implies an implausible distance to the reading that follows it
- **THEN** the system warns, naming which neighbour the jump is measured against

#### Scenario: Warning never blocks
- **WHEN** the owner confirms a warned reading
- **THEN** it is stored and remains marked as confirmed despite the warning

### Requirement: One distance unit per vehicle
The system SHALL use a single distance unit per vehicle for all readings, records and analytics, and SHALL label derived values (such as efficiency per 100 distance units) in that unit. The unit SHALL NOT be changeable once the vehicle has any distance data.

#### Scenario: Labels follow the unit
- **WHEN** a kilometre vehicle's efficiency is shown
- **THEN** it is labelled kWh/100 km

#### Scenario: Unit locked after data exists
- **WHEN** the owner tries to change the unit of a vehicle that already has readings
- **THEN** the system refuses and explains that the unit is fixed once data exists

#### Scenario: Unit can be fixed before data exists
- **WHEN** the owner changes the unit of a vehicle with no distance data
- **THEN** the change is stored

### Requirement: Latest known battery level
The system SHALL work out a vehicle's latest known battery level as the newest of two observations: the level on its latest odometer reading that carries one, and the level after charging on its latest charging session that has one, dated when that charge ended. It SHALL report the level, the time it applies to and its source, and show it on Home and the vehicle cards.

#### Scenario: A charge newer than the last check
- **WHEN** the latest weekly check recorded 56% two days ago and the owner logs a charge that ended yesterday at 80%
- **THEN** the Battery tile shows 80% as of the end of that charge

#### Scenario: A check newer than the last charge
- **WHEN** a charge ended at 80% yesterday and the owner records a weekly check of 71% today
- **THEN** the Battery tile shows 71% as of today's check

#### Scenario: A charge without a level after charging
- **WHEN** the newest charge was logged with the energy into the battery and no battery levels, and the latest weekly check recorded 56%
- **THEN** the Battery tile shows 56% from the weekly check

#### Scenario: Editing a charge
- **WHEN** the owner edits the battery level after charging of the newest charge from 80% to 75%
- **THEN** the Battery tile shows 75% as of the end of that charge

#### Scenario: No level anywhere
- **WHEN** no reading and no charge of a vehicle has a battery level
- **THEN** the Battery tile shows no level, as it does today

#### Scenario: The agent sees the same level
- **WHEN** an agent lists the odometer readings of a vehicle whose newest charge ended at 80% after its newest weekly check
- **THEN** the result includes a latest battery level of 80% with the time it applies and that it came from a charging session

#### Scenario: Analytics are unchanged
- **WHEN** a charge is logged
- **THEN** the efficiency, capacity and charging figures are the same as they would be without this requirement
