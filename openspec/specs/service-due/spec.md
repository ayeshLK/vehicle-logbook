# service-due Specification

## Purpose

Defines how the next expected service is tracked from the values the garage provides, so the owner can see what is due by distance or date without depending on an agent conversation.

## Requirements

### Requirement: Record next-due values
The system SHALL allow each work type on a service record to carry its own next-due odometer reading and next-due date, each optional.

#### Scenario: Two work types, two next-dues
- **WHEN** the owner records a visit with work types "service" and "wheel alignment", next-due odometer 20,000 for service and 15,000 for wheel alignment
- **THEN** each value is stored against its own work type and creates its own due item

#### Scenario: Neither value given
- **WHEN** a work type on a visit has no next-due odometer or date
- **THEN** it creates no due item for that work type

### Requirement: Current due items
The system SHALL treat, for each work type, the most recent visit that includes that work type with a next-due value as its current due item, and SHALL show earlier ones as superseded.

#### Scenario: Newer visit supersedes
- **WHEN** a later visit that includes the same work type records a new next-due odometer
- **THEN** the earlier due item for that work type is no longer shown as due

#### Scenario: Other work types untouched
- **WHEN** a later visit includes only "service" and the current "wheel alignment" due item came from an earlier visit
- **THEN** the wheel alignment due item stays current

#### Scenario: Visit without a next-due value
- **WHEN** a later visit includes a work type but records no next-due value for it
- **THEN** the earlier due item for that work type stays current

### Requirement: Due status
The system SHALL compute whether each due item is upcoming, due soon or overdue from the latest odometer reading and the current date, and SHALL state which value (distance or date) determined the status.

#### Scenario: Distance remaining
- **WHEN** the latest odometer is 19,200 km and the next-due odometer is 20,000 km
- **THEN** the item shows 800 km remaining

#### Scenario: Overdue by date
- **WHEN** the next-due date has passed
- **THEN** the item is overdue and states that the date determined it

#### Scenario: No recent odometer
- **WHEN** the latest odometer reading is older than a threshold (default 14 days, configurable)
- **THEN** the status states that distance remaining may be out of date

### Requirement: Configurable due-soon window
The system SHALL treat an item as due soon when it is within a configurable distance or a configurable time of its next-due value, whichever is reached first, with defaults of 1,000 distance units and 30 days.

#### Scenario: Within the distance window
- **WHEN** the next-due odometer is 20,000 and the latest odometer is 19,300
- **THEN** the item is due soon, and the status states that distance determined it

#### Scenario: Within the time window
- **WHEN** the next-due date is 20 days away and the distance remaining is above the window
- **THEN** the item is due soon, and the status states that the date determined it

#### Scenario: Change the window
- **WHEN** the owner sets the distance window to 1,500
- **THEN** items within 1,500 of their next-due odometer are shown as due soon

### Requirement: Estimated time to reach the due distance
The system SHALL estimate when a due distance will be reached from the vehicle's recent average distance per day, SHALL label it as an estimate, and SHALL show it only when there are enough recent readings (default at least 3 in the last 30 days, configurable).

#### Scenario: Enough recent readings
- **WHEN** 800 remain to the next-due odometer and the recent average is 40 per day
- **THEN** the item shows an estimate of about 20 days

#### Scenario: Too few readings
- **WHEN** fewer than the required number of readings exist in the recent period
- **THEN** no estimate is shown and the item states that there is not enough recent data

#### Scenario: Date and estimate disagree
- **WHEN** the estimated date for the due distance falls after the next-due date
- **THEN** the item shows the earlier of the two as the expected due date and states which one it is

### Requirement: Due list and overdue badge
The system SHALL show the current due items on the vehicle's home screen, ordered by urgency, with a badge counting items that are overdue or due soon. Delivering notifications outside the application is out of scope.

#### Scenario: Badge shows urgent items
- **WHEN** one item is overdue and one is due soon
- **THEN** the home screen shows both in the due list with a badge count of 2

#### Scenario: Nothing due
- **WHEN** no current due item is overdue or due soon
- **THEN** no badge is shown and upcoming items are still listed

### Requirement: What is due query
The system SHALL show all current due items for a vehicle in the web interface and through the agent interface.

#### Scenario: Ask what is due
- **WHEN** the owner or an agent requests what is due
- **THEN** each current due item is returned with its remaining distance or time and its status
