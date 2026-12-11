# Spec Delta

## ADDED Requirements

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
