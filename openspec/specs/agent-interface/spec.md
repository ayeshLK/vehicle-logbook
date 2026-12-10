# agent-interface Specification

## Purpose

Defines the MCP interface that lets an external agent record and query vehicle data through meaningful domain operations, with safeguards on writes, while the application stays fully usable without any agent.

## Requirements

### Requirement: Domain operations
The system SHALL expose MCP tools for recording a weekly check, charging sessions and service records (with work types, key/values, notes and next-due values); correcting and deleting those records; attaching a file to a service record; asking what is due; and querying records, trends and analytics. It SHALL NOT expose generic table access.

#### Scenario: Record a charge
- **WHEN** an agent calls the charging tool with category, type, both energy figures, odometer and state of charge values
- **THEN** the session is stored with the same validation as the web interface

#### Scenario: No generic access
- **WHEN** an agent looks for a tool that reads or writes arbitrary tables
- **THEN** none exists

### Requirement: Same rules as other interfaces
The system SHALL apply identical validation and business rules to MCP calls as to the web interface.

#### Scenario: Invalid value
- **WHEN** an agent submits a state of charge of 110
- **THEN** the call fails with an error describing the problem

### Requirement: Name lookup
The system SHALL let an agent look up existing keys, metrics, charging sources, work types and providers so it can reuse them instead of inventing new spellings.

#### Scenario: Look up keys
- **WHEN** an agent requests known keys matching "tread"
- **THEN** the system returns the existing matching keys

### Requirement: Warnings require explicit confirmation
The system SHALL return validation warnings (odometer order or jump, state of charge order, battery-side above charger-side, duplicates, VIN mismatch) to the agent without storing the write, and SHALL store it only when the agent repeats the same call with an explicit confirmation.

#### Scenario: Warned write
- **WHEN** an agent submits an odometer reading that triggers a jump warning
- **THEN** the call returns the warning and nothing is stored

#### Scenario: Explicit confirm
- **WHEN** the agent repeats the identical call with confirmation set
- **THEN** the reading is stored and marked as confirmed despite the warning

#### Scenario: Changed payload
- **WHEN** the agent changes a value and repeats the call with confirmation
- **THEN** the system re-validates it and may warn again

### Requirement: Preview inferred values
The system SHALL support a preview for writes whose values were inferred or ambiguous, returning the record as it would be stored and storing it only after the agent confirms.

#### Scenario: Preview before commit
- **WHEN** an agent submits a record flagged as inferred
- **THEN** the system returns the record as it would be stored and stores it only after confirmation

### Requirement: Access levels
The system SHALL support three access levels for agents, read-only, write without delete, and full, SHALL default to read-only, and SHALL refuse any call above the configured level.

#### Scenario: Read-only default
- **WHEN** no level has been configured and an agent attempts to record a charge
- **THEN** the call is refused

#### Scenario: Write without delete
- **WHEN** the level is write without delete and an agent attempts to delete a record
- **THEN** the call is refused and recording calls continue to work

### Requirement: Confirm corrections and deletions
The system SHALL require explicit confirmation for any agent deletion and for any agent correction of an existing value, returning what would change before it does.

#### Scenario: Delete a session
- **WHEN** an agent asks to delete a charging session at the full level
- **THEN** the call returns the record that would be removed and deletes it only after explicit confirmation

### Requirement: Audit of agent changes
The system SHALL mark changes made through the agent interface with their time, tool and the previous values, and SHALL let the owner list them.

#### Scenario: Review agent changes
- **WHEN** an agent corrects a value and the owner opens the agent-changes list
- **THEN** the change appears with its time, the tool used, the previous value and the new value

### Requirement: Attach a file through the agent
The system SHALL let an agent attach a file to an existing service record within the same type and size limits as the web interface, and SHALL NOT interpret the file's contents.

#### Scenario: Attach a report
- **WHEN** an agent attaches a PDF to an existing service record
- **THEN** the file is stored unmodified and linked to the record

#### Scenario: Unsupported file
- **WHEN** an agent attaches a file of an unsupported type
- **THEN** the call is refused with a reason

### Requirement: Query tools
The system SHALL expose tools to retrieve recent records, trend data for a metric and analytics results with their stated basis.

#### Scenario: Ask for efficiency
- **WHEN** an agent requests efficiency for the last three months
- **THEN** the result includes the values, which energy figure (battery-side or charger-side) each uses, whether each is corrected, and any windows omitted for lack of data

### Requirement: Bounded query results
The system SHALL limit the size of each query result, SHALL indicate when more results exist and SHALL support continuing from where the previous result ended.

#### Scenario: Long history
- **WHEN** an agent requests all charging sessions and more than the limit exist
- **THEN** the result contains the first page, states that more exist and provides a way to fetch the next page

### Requirement: Authenticated access
The system SHALL require authentication for MCP calls.

#### Scenario: No credentials
- **WHEN** a call arrives without valid credentials
- **THEN** it is refused

### Requirement: Works without an agent
The system SHALL provide all recorded-data and chart functionality through its web interface without an agent connected.

#### Scenario: No agent
- **WHEN** no agent is configured
- **THEN** the owner can record data and view charts through the web interface
