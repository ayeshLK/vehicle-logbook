# metrics-and-measurements Specification

## Purpose

Defines metrics as data (not hard-coded fields) and measurements as structured, historical readings with provenance, so recurring key/value details and the owner's own checks can be charted as trends.

## Requirements

### Requirement: Metric definitions
The system SHALL support metric definitions with a name, unit, kind (measured or derived), preferred x-axis (odometer or time) and optional lower and upper limits.

#### Scenario: Define a metric
- **WHEN** the owner defines metric "tread front left" with unit mm, measured, odometer axis and lower limit 3 mm
- **THEN** the metric is stored and available for recording measurements

#### Scenario: Add a metric without code changes
- **WHEN** the owner adds a new metric definition
- **THEN** it becomes usable in recording and charts with no other change

#### Scenario: Limits in the wrong order
- **WHEN** the owner sets a lower limit above the upper limit
- **THEN** the system rejects the definition

### Requirement: Built-in starter metrics
The system SHALL provide built-in measured metrics for 12V battery voltage, high-voltage pack voltage, minimum cell voltage and maximum cell voltage, and SHALL link a service key/value to one of them when its key matches the metric's name or a known alias.

#### Scenario: Garage key matches a starter metric
- **WHEN** the owner records a service with the key "12v battery voltage" and value 12.6
- **THEN** the value is also stored as a measurement of the built-in 12V battery voltage metric

#### Scenario: Unmatched key
- **WHEN** a key matches no metric
- **THEN** it stays a plain key/value until the owner promotes it

### Requirement: Built-in derived metrics
The system SHALL expose computed analytics (energy efficiency, battery capacity estimate, charging efficiency, average and peak charging power, cell voltage spread) as built-in derived metrics that can be charted like any other metric, and SHALL NOT allow measurements to be recorded against them.

#### Scenario: Chart a derived metric
- **WHEN** the owner opens the cell voltage spread metric
- **THEN** its computed history is available to the trend chart

#### Scenario: Recording to a derived metric
- **WHEN** a measurement is submitted for a derived metric
- **THEN** the system rejects it and states that the metric is computed

### Requirement: Record measurements
The system SHALL store a measurement with vehicle, metric, observation time, value and unit, and optional odometer reading, service record, source, method and phase.

#### Scenario: Reading at a service
- **WHEN** the owner records tread front left 5.2 mm from a service with source "garage report"
- **THEN** the measurement is stored with its source and linked to the service record

#### Scenario: Missing readings
- **WHEN** a metric has no reading for a period
- **THEN** the system treats it as absent and SHALL NOT interpret it as zero

### Requirement: Unit must match the metric
The system SHALL reject a measurement whose unit differs from its metric's unit and SHALL NOT convert units silently.

#### Scenario: Millivolts for a volt metric
- **WHEN** the owner records 12600 mV against a metric whose unit is V
- **THEN** the system rejects it and states the expected unit

### Requirement: Measurement context
The system SHALL allow a measurement to carry optional context: rest state (at rest or not), state of charge and temperature.

#### Scenario: 12V at rest
- **WHEN** the owner records 12V voltage 12.6 with rest state "at rest"
- **THEN** the context is stored with the reading and available to charts and filters

#### Scenario: Pack voltage with SOC
- **WHEN** the owner records pack voltage with state of charge 80%
- **THEN** the state of charge is stored with the reading

### Requirement: Before and after phase
The system SHALL allow a measurement to be marked "before" or "after", for readings such as wheel alignment taken before and after an adjustment.

#### Scenario: Alignment pair
- **WHEN** a visit records front left camber -0.8 deg before and -0.3 deg after
- **THEN** both are stored as measurements of the same metric with their phases

### Requirement: Promote a key to a metric
The system SHALL allow the owner to promote an existing key/value key to a metric, converting its numeric history into measurements and keeping any group and phase.

#### Scenario: Promote
- **WHEN** the owner promotes the key "tread front left" which has three numeric values across services
- **THEN** a metric is created and the three values appear as measurements in the metric's history

#### Scenario: Non-numeric values skipped
- **WHEN** a key has some non-numeric values at promotion
- **THEN** those values are left as key/value pairs and the owner is told how many were skipped

#### Scenario: Phase carried over
- **WHEN** a promoted key has values marked before and after
- **THEN** the measurements keep their phases

### Requirement: Promoted keys stay linked
The system SHALL convert any later key/value with a promoted key into a measurement automatically, and SHALL keep the key/value and its measurement as one record so that editing either updates both.

#### Scenario: Next service
- **WHEN** the owner records a new service with the promoted key "tread front left"
- **THEN** a measurement is created without a further promotion step

#### Scenario: Edit propagates
- **WHEN** the owner changes the value on the service record
- **THEN** the linked measurement shows the new value and no duplicate is created

### Requirement: Weekly check entry
The system SHALL provide one entry for a routine check combining an odometer reading with optional state of charge, 12V voltage and pack voltage, creating the odometer reading and the measurements together.

#### Scenario: Weekly check
- **WHEN** the owner enters odometer 12,430, SOC 80%, 12V 12.6 (at rest) and pack voltage 380 in one entry
- **THEN** an odometer reading tagged "manual check" carrying the state of charge and the two measurements are stored, with the state of charge also attached to the pack voltage as context

#### Scenario: Odometer only
- **WHEN** the owner enters only an odometer reading
- **THEN** the odometer reading is stored with no measurements

#### Scenario: Warned reading
- **WHEN** the entered odometer triggers an ordering or jump warning
- **THEN** the owner must confirm before the odometer reading and measurements are stored

### Requirement: Preserve provenance
The system SHALL keep source and method with each measurement, SHALL suggest previously used source names, and SHALL NOT merge readings from different sources into one series without the owner's choice.

#### Scenario: Different sources
- **WHEN** battery readings exist from "garage report" and "own check"
- **THEN** they are shown and queryable as separate sources

### Requirement: Correct or remove a measurement
The system SHALL allow correcting or deleting a measurement, SHALL keep a history of changed values, and SHALL make a measurement linked to a service key/value editable only through that service record.

#### Scenario: Correct a reading
- **WHEN** the owner changes a manual measurement from 12.6 to 12.4
- **THEN** the new value is current, the old value remains in the change history and charts use the new value

#### Scenario: Linked measurement
- **WHEN** the owner tries to delete a measurement that came from a service key/value
- **THEN** the system directs the owner to edit that service record
