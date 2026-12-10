# Spec Delta

## ADDED Requirements

### Requirement: Edit a visit from the Service screen
The system SHALL let the owner edit a saved service visit from the Service screen, using the same form as recording, filled with the visit's saved values.

#### Scenario: Open an edit
- **WHEN** the owner chooses Edit on a visit
- **THEN** the form opens showing that visit's saved date, odometer, station, work types, readings, notes, identifiers and cost

#### Scenario: Save a change
- **WHEN** the owner changes the cost and saves
- **THEN** the visit shows the new cost and its other values are unchanged

#### Scenario: Leave without saving
- **WHEN** the owner leaves the edit form without saving
- **THEN** the visit is unchanged

### Requirement: Edits are checked like a new visit
The system SHALL apply to an edited visit the same checks and warnings as when recording one, and SHALL NOT save the edit until the owner has confirmed any warning.

#### Scenario: Warning on an edit
- **WHEN** the owner edits the odometer to a value lower than an earlier reading and saves
- **THEN** the system shows the warning and saves nothing until the owner confirms

#### Scenario: Invalid value
- **WHEN** the owner saves an edit with an invalid value
- **THEN** the system shows the message beside that field and saves nothing

#### Scenario: Not a duplicate of itself
- **WHEN** the owner saves an edit that leaves the date and station unchanged
- **THEN** the visit is not flagged as a likely duplicate of itself

### Requirement: Correct readings while editing
The system SHALL let the owner change, add and remove the garage's readings on a visit while editing it, and SHALL keep the previous value of a changed reading in its change history.

#### Scenario: Change a reading
- **WHEN** the owner changes the value of "tread front left" from "5.2" to "5.0" and saves
- **THEN** the visit shows 5.0 as the current value and the previous value 5.2 remains in the change history

#### Scenario: Add a reading
- **WHEN** the owner adds the reading "coolant level" with value "OK" and saves
- **THEN** the visit shows the new reading

#### Scenario: Remove a reading
- **WHEN** the owner removes a reading and saves
- **THEN** the visit no longer shows it

### Requirement: An edit is all or nothing
The system SHALL apply the changes to a visit and to its readings together, or not at all.

#### Scenario: One part is refused
- **WHEN** the owner saves an edit in which one reading change is refused
- **THEN** neither the visit's fields nor any reading is changed

### Requirement: Records that depend on a visit follow an edit
The system SHALL keep the odometer history, what is due and the analytics in step with an edited visit.

#### Scenario: Odometer history follows
- **WHEN** the owner changes a visit's odometer and saves
- **THEN** the odometer history entry created by that visit shows the new value

#### Scenario: What is due follows
- **WHEN** the owner changes the next-due odometer of a work type on a visit and saves
- **THEN** what is due uses the new next-due value

### Requirement: Editing leaves documents as they are
The system SHALL keep a visit's attached documents, and the links from readings to them, unchanged by an edit.

#### Scenario: Visit with documents
- **WHEN** the owner edits a visit that has an attached document linked to a reading and saves
- **THEN** the document is still attached and the reading is still linked to it
