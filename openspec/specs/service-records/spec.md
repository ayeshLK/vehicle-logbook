# service-records Specification

## Purpose

Defines service visits as records that can hold free-text notes, free-form key/value details and attached documents, so anything a service advisor provides can be captured without a predefined schema.

## Requirements

### Requirement: Record a service visit
The system SHALL store a service record for a vehicle with a date, an odometer reading, one or more work types and a provider (the service station), all required, and SHALL suggest previously used provider names as the owner types.

#### Scenario: Regular service
- **WHEN** the owner records a visit with work type "service" at 10,000 km on a given date at provider "Station X"
- **THEN** the record is stored and appears in the vehicle's history

#### Scenario: Service and alignment in one visit
- **WHEN** the owner records one visit with work types "service" and "wheel alignment", one job number, one cost and one set of attachments
- **THEN** a single record is stored carrying both work types

#### Scenario: Work type required
- **WHEN** the owner submits a service record with no work type
- **THEN** the system rejects it and reports the missing field

#### Scenario: Provider required
- **WHEN** the owner submits a service record without a provider
- **THEN** the system rejects it and reports the missing field

#### Scenario: Provider suggested
- **WHEN** the owner starts typing "Stat" and "Station X" was used before
- **THEN** "Station X" is offered, so the same station is not recorded under several spellings

#### Scenario: Odometer joins the history
- **WHEN** a service record is stored with an odometer reading
- **THEN** the reading is added to the vehicle's odometer history tagged "service", with the visit date as its timestamp, and is subject to the same ordering and jump checks as a manual reading

### Requirement: Managed work types
The system SHALL offer a list of work types (service, wheel alignment, repair and inspection to start), SHALL let the owner add further work types by name, and SHALL suggest existing names as the owner types.

#### Scenario: Add a work type
- **WHEN** the owner adds the work type "tyre replacement" while recording a visit
- **THEN** it is created and available for later records, with no other change needed

#### Scenario: Reuse an existing name
- **WHEN** the owner starts typing "wheel" and "wheel alignment" exists
- **THEN** the existing work type is offered so duplicates are not created

### Requirement: State of charge at the visit
The system SHALL allow an optional state of charge (percent, 0 to 100) on a service record, SHALL attach it to the visit's odometer reading, and SHALL use it as the default context for voltage measurements taken from the visit.

#### Scenario: Garage reports SOC
- **WHEN** the owner records a visit with state of charge 80% and pack voltage 380
- **THEN** the reading and the pack voltage measurement both carry 80%

#### Scenario: Out of range
- **WHEN** the owner enters a state of charge of 120
- **THEN** the system rejects it

### Requirement: Visit identifiers
The system SHALL allow a service record to carry a job number, service advisor and technician, each optional.

#### Scenario: Identifiers from the report
- **WHEN** the owner enters job number "J-1042", advisor and technician names
- **THEN** they are stored on the record and searchable

### Requirement: Check the report VIN
The system SHALL allow the VIN printed on a service report to be entered and SHALL warn when it differs from the registered vehicle's VIN.

#### Scenario: VIN mismatch
- **WHEN** the owner enters a report VIN that differs from the vehicle's VIN
- **THEN** the system warns and requires confirmation before storing

#### Scenario: No VIN on file
- **WHEN** the vehicle has no VIN registered
- **THEN** the report VIN is stored without a comparison

### Requirement: Free-text notes
The system SHALL allow free-text notes on a service record.

#### Scenario: Add a note
- **WHEN** the owner adds the note "Advisor recommends checking rear brakes next visit"
- **THEN** the note is stored with the record exactly as written

### Requirement: Key/value details
The system SHALL allow any number of key/value pairs on a service record, each with an optional unit, and SHALL keep the original text of the value.

#### Scenario: Numeric detail
- **WHEN** the owner adds key "tread front left", value "5.2", unit "mm"
- **THEN** the pair is stored with the value usable as a number and the original text preserved

#### Scenario: Non-numeric detail
- **WHEN** the owner adds key "coolant level", value "OK"
- **THEN** the pair is stored as text and is not used in numeric trends

### Requirement: Grouped and phased key/values
The system SHALL allow a key/value pair to carry an optional group label and an optional phase of "before" or "after", so that sets such as wheel alignment readings can be recorded and compared.

#### Scenario: Alignment before and after
- **WHEN** the owner records "front left camber" -0.8 deg as "before" and -0.3 deg as "after" in group "wheel alignment"
- **THEN** both values are stored on the record and shown together under the group

#### Scenario: Ungrouped values
- **WHEN** a pair has no group or phase
- **THEN** it behaves as an ordinary key/value pair

### Requirement: Suggest existing keys
The system SHALL suggest previously used keys when the owner enters a key, to reduce inconsistent spellings.

#### Scenario: Suggestion
- **WHEN** the owner starts typing "tread" and a key "tread front left" already exists
- **THEN** the existing key is offered

### Requirement: Attach documents
The system SHALL allow documents (PDF, JPEG, PNG or HEIC, up to 20 MB each) to be attached to a service record and SHALL retain the original file unmodified.

#### Scenario: Attach a service report
- **WHEN** the owner attaches a PDF received from the garage
- **THEN** the file is stored and linked to the service record, and can be downloaded identically later

#### Scenario: Unsupported file
- **WHEN** the owner attaches a file of an unsupported type or above the size limit
- **THEN** the system rejects it with a reason

### Requirement: Link details to attachments
The system SHALL allow a key/value pair to reference the attachment it was taken from.

#### Scenario: Trace a value to its source
- **WHEN** the owner views a key/value pair linked to an attachment
- **THEN** the system offers to open that attachment

### Requirement: Edit a service record
The system SHALL allow editing a service record and SHALL keep a history of changes to key/value values.

#### Scenario: Correct a value
- **WHEN** the owner changes a value from "5.2" to "5.0"
- **THEN** the new value is current and the previous value remains in the change history

### Requirement: Optional service cost
The system SHALL accept an optional total cost with currency on a service record, SHALL accept zero as an explicit value for a free service, and SHALL treat an absent cost as not recorded, never as zero.

#### Scenario: Paid service
- **WHEN** the owner records a service with total cost 18,500 in LKR
- **THEN** the cost and currency are stored with the record

#### Scenario: Free service
- **WHEN** the owner records a service with cost 0 (for example a free service under warranty)
- **THEN** the record is stored as a free service and the zero counts in cost totals

#### Scenario: Cost not entered
- **WHEN** the owner records a service without a cost
- **THEN** the record is stored with no cost and is not counted as zero in any total

### Requirement: Delete a service record
The system SHALL allow deleting a service record, SHALL remove the odometer history reading and due item it created, and SHALL ask whether to delete or keep its attachments.

#### Scenario: Delete and remove attachments
- **WHEN** the owner deletes a service record and chooses to delete its attachments
- **THEN** the record, its key/value pairs, its history reading, its due item and its attachment files are removed

#### Scenario: Delete and keep attachments
- **WHEN** the owner deletes a service record and chooses to keep its attachments
- **THEN** the files remain stored, unlinked from any record, and can be viewed or attached to another record

#### Scenario: Earlier due item restored
- **WHEN** the deleted record held the current due item for one of its work types
- **THEN** the most recent earlier due item for that work type becomes current again

### Requirement: Warn on likely duplicate service records
The system SHALL warn when a new service record matches an existing one for the same vehicle on the job number and date, or, when there is no job number, on the date, provider and odometer reading, and SHALL require confirmation before storing it.

#### Scenario: Same job entered twice
- **WHEN** the owner enters a service with job number "J-1042" on a date that already has a record with that job number
- **THEN** the system warns of a likely duplicate and requires confirmation

#### Scenario: No job number
- **WHEN** a new record has no job number but matches an existing one on date, provider and odometer
- **THEN** the system warns of a likely duplicate

#### Scenario: Two genuine visits
- **WHEN** two records on the same date have different job numbers
- **THEN** no duplicate warning is shown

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
