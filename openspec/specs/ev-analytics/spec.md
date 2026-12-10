# ev-analytics Specification

## Purpose

Defines analytics derived from raw charging and odometer records: efficiency, charging efficiency, an apparent battery capacity estimate and charging power trends, each stating which energy figure it uses and handling incomplete data.

## Requirements

### Requirement: Derived values are computed
The system SHALL compute derived analytics from the underlying records so that correcting a record updates the results.

#### Scenario: Correct a charging session
- **WHEN** the owner corrects the energy value of a session
- **THEN** efficiency and capacity results that depend on it reflect the corrected value

### Requirement: Energy efficiency
The system SHALL compute energy efficiency (kWh per 100 distance units) over windows between odometer readings and SHALL report two figures labelled by their energy side: battery-side (driving efficiency) and charger-side (energy cost of driving, including charging loss).

#### Scenario: Insufficient data
- **WHEN** a window has no odometer reading at one end
- **THEN** no efficiency value is produced for it

### Requirement: Correct efficiency for stored energy
The system SHALL compute the energy used in a window as the battery-side energy charged within it plus the stored energy at its start minus the stored energy at its end, where stored energy is state of charge times battery capacity, and SHALL report the charger-side figure scaled for charging loss.

#### Scenario: Corrected window
- **WHEN** a 400 km window starts at 80% and ends at 70% state of charge, battery capacity is 50 kWh, and 57 kWh battery-side (60 kWh charger-side) was charged within it
- **THEN** energy used is 62 kWh, giving 15.5 kWh/100 km battery-side and about 16.3 kWh/100 km charger-side

#### Scenario: State of charge unknown at one end
- **WHEN** the state of charge is not recorded at the start or end of a window
- **THEN** efficiency is computed from charged energy alone and labelled "uncorrected"

#### Scenario: No battery capacity available
- **WHEN** there is neither a capacity estimate nor a rated capacity
- **THEN** efficiency is labelled "uncorrected"

### Requirement: Efficiency window boundaries
The system SHALL form windows between consecutive odometer readings, SHALL count only sessions that start strictly between the two readings as charged within the window, and SHALL take the state of charge at a boundary from the record that created the reading: a session's end state of charge at the window's start and its start state of charge at the window's end, or the state of charge stored on a manual or service reading.

#### Scenario: Window between two sessions
- **WHEN** a session ends at odometer 12,000 with 95% state of charge, the next session starts at odometer 12,250 with 25%, nothing was charged between them and battery capacity is 50 kWh
- **THEN** energy used is 35 kWh, giving 14 kWh/100 km

#### Scenario: Boundary session not double counted
- **WHEN** a session starts at the reading that ends a window
- **THEN** its charged energy counts toward the next window through its end state of charge, and not toward this window

### Requirement: Inputs to the efficiency correction
The system SHALL take battery capacity for the correction from the median of the latest qualifying capacity estimates (default the last 5), else the rated capacity, and SHALL scale the charger-side figure by the charging loss of the sessions within the window, or by the vehicle's median charging efficiency when the window has none.

#### Scenario: Median capacity used
- **WHEN** the last five qualifying estimates are 49.8, 50.2, 50.0, 49.5 and 50.4 kWh
- **THEN** the correction uses 50.0 kWh

#### Scenario: No sessions in the window
- **WHEN** a window has no sessions within it
- **THEN** the charger-side figure is scaled by the vehicle's median charging efficiency and labelled accordingly

### Requirement: Minimum window distance
The system SHALL produce an efficiency value only for windows of at least a minimum distance (default 50 distance units, configurable) and SHALL merge shorter windows with the next one.

#### Scenario: Short window merged
- **WHEN** a 20 km window is followed by a 60 km window
- **THEN** one 80 km window is evaluated, not two separate values

### Requirement: Battery capacity estimate
The system SHALL estimate apparent battery capacity from battery-side energy divided by the change in state of charge, using only sessions whose battery-side energy was read from the vehicle and whose state of charge change meets a minimum (default 30 percentage points, configurable), and SHALL label the result as an estimate. Where the vehicle has a rated capacity, the estimate SHALL also be shown as a share of it.

#### Scenario: Qualifying session
- **WHEN** a session adds 37.9 kWh battery-side from 25% to 100%
- **THEN** the system produces a capacity estimate of about 50.5 kWh from that session

#### Scenario: Share of rated capacity
- **WHEN** the rated capacity is 51 kWh and the estimate is 49.5 kWh
- **THEN** the system shows about 97% of rated capacity and still labels it an estimate

#### Scenario: Charging type does not matter
- **WHEN** qualifying AC and DC sessions exist
- **THEN** both contribute to the same capacity series, because the estimate uses battery-side energy

#### Scenario: Worked-out energy excluded
- **WHEN** a session's energy into the battery was worked out from the battery levels
- **THEN** it is excluded from the capacity estimate (using the rated capacity to estimate the capacity would be circular), the rated capacity is used for the efficiency correction, and the system says why no estimate exists

#### Scenario: Small top-up excluded
- **WHEN** a session changes state of charge by less than the minimum
- **THEN** it is excluded from the capacity estimate but still counted for cost and efficiency

#### Scenario: Not shown as health
- **WHEN** the estimate is displayed
- **THEN** it is labelled as an estimate based on the vehicle's displayed state of charge and is not presented as a state-of-health value

### Requirement: Charger energy per battery point
The system SHALL derive, for every session with both states of charge whose rise meets the minimum change (default 30 percentage points), the charger-side energy per percentage point of state of charge, separately for AC and DC, and SHALL present it as an indicator that works without any battery-side energy: a rising trend means the battery holds less or charging has become less efficient, and the two are not separated. It SHALL NOT be presented as a state-of-health value.

#### Scenario: Levels-only vehicle
- **WHEN** a vehicle shows only a battery percentage and the owner logs charges with the charger-side energy and the battery levels
- **THEN** the system shows charger energy per 1% of battery for AC and DC and its trend, and states that no capacity estimate is possible

#### Scenario: Small top-up excluded
- **WHEN** a session raises the battery level by less than the minimum
- **THEN** it is left out of this indicator

### Requirement: Charging efficiency
The system SHALL compute charging efficiency per session as battery-side energy divided by charger-side energy for sessions whose battery-side energy was read from the vehicle, and SHALL show its trend separately for AC and DC sessions. A session whose energy was worked out from battery levels has no charging efficiency.

#### Scenario: Session charging efficiency
- **WHEN** a session has 38.5 kWh charger-side and 37.9 kWh battery-side
- **THEN** its charging efficiency is about 98.4%

#### Scenario: AC and DC kept apart
- **WHEN** both AC and DC sessions exist
- **THEN** each type has its own charging-efficiency series and they are not combined in one trend

### Requirement: Charging power trend
The system SHALL derive each session's average charging power from charger-side energy and duration, SHALL show average and, where recorded, peak power as trends separated by charging type, and SHALL show each session's start and end state of charge alongside so comparability can be judged.

#### Scenario: Derived average power
- **WHEN** a session delivered 38.5 kWh charger-side over 45 minutes
- **THEN** its average power is about 51.3 kW

#### Scenario: Trend by type
- **WHEN** both AC and DC sessions exist
- **THEN** each type has its own power trend

#### Scenario: Peak power absent
- **WHEN** a session has no recorded peak power
- **THEN** it appears in the average-power trend and is omitted from the peak trend

#### Scenario: Different SOC windows
- **WHEN** two sessions cover very different state of charge ranges
- **THEN** the trend shows each session's range so the difference is visible, and does not present a change between them as a degradation signal

### Requirement: Cell voltage spread
The system SHALL compute cell voltage spread (maximum minus minimum cell voltage) for each service where both values were recorded, and SHALL show the state of charge recorded at that visit alongside it.

#### Scenario: Spread from a service
- **WHEN** a service records maximum cell voltage 3.912 V and minimum 3.905 V at 80% state of charge
- **THEN** the system reports a spread of 0.007 V at 80% state of charge

#### Scenario: Only one value recorded
- **WHEN** only the maximum or only the minimum cell voltage was recorded
- **THEN** no spread is produced for that service

#### Scenario: Comparison at different SOC
- **WHEN** two services have spreads recorded at state of charge values differing by more than a tolerance (default 10 percentage points, configurable)
- **THEN** the trend marks them as not directly comparable

### Requirement: Cost reporting
The system SHALL report charging cost totals and cost per distance unit over a date range, ignoring sessions without cost rather than counting them as zero. Cost per energy unit SHALL be based on charger-side energy.

#### Scenario: Six-month spend
- **WHEN** the owner requests charging cost for the last six months
- **THEN** the total covers sessions with cost and states how many sessions lacked cost

### Requirement: Maintenance cost reporting
The system SHALL report service cost totals over a date range, counting free services (cost zero) and excluding services with no recorded cost, and SHALL state how many of each there were.

#### Scenario: Maintenance spend
- **WHEN** the owner requests service cost for the last twelve months and two services have a cost, one was free and one has no cost recorded
- **THEN** the total covers the two paid services, reports one free service and states that one service has no cost recorded

### Requirement: Total running cost per distance
The system SHALL report charging cost plus maintenance cost per distance unit over a date range, SHALL state which costs it includes and how many records lacked cost, and SHALL NOT imply that it includes costs the system does not record (such as insurance or purchase price).

#### Scenario: Combined figure
- **WHEN** the owner requests running cost for the last twelve months
- **THEN** the figure is shown with a statement that it covers charging and maintenance only and a count of records without cost

### Requirement: Monthly breakdown
The system SHALL show a month-by-month table of distance driven, energy charged (battery-side and charger-side), charging cost, maintenance cost and efficiency for a chosen range, attributing each efficiency window to the month in which it ends.

#### Scenario: Six months
- **WHEN** the owner requests the monthly breakdown for the last six months
- **THEN** six rows are shown, and a month with no data shows its missing values as absent, not zero
