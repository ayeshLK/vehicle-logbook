# trend-charts Specification

## Purpose

Defines how metric history is shown as trend charts that reveal direction without overstating what sparse data can support.

## Requirements

### Requirement: Trend chart per metric
The system SHALL show a chart of a metric's measurements for a vehicle.

#### Scenario: View a metric
- **WHEN** the owner opens a metric with several measurements
- **THEN** a chart shows each measurement as a point in observation order

### Requirement: Odometer or time axis
The system SHALL let the owner switch the x-axis between odometer and time, defaulting to the metric's preferred axis.

#### Scenario: Switch axis
- **WHEN** the owner switches from odometer to time
- **THEN** the same measurements are re-plotted against time

#### Scenario: Missing odometer
- **WHEN** a measurement has no odometer reading and the odometer axis is selected
- **THEN** it is omitted from the chart and the chart states how many points were omitted

### Requirement: Gaps stay gaps
The system SHALL NOT draw missing readings as zero.

#### Scenario: Gap between readings
- **WHEN** no measurement exists for a long interval
- **THEN** the chart shows no value in that interval

### Requirement: Limit lines
The system SHALL show a metric's lower and upper limits on its chart when they are defined.

#### Scenario: Lower limit shown
- **WHEN** a metric has a lower limit of 3 mm
- **THEN** the chart displays a line at 3 mm

#### Scenario: Both limits shown
- **WHEN** a metric has a lower and an upper limit
- **THEN** the chart displays both lines

### Requirement: Before and after phases
The system SHALL show the "after" measurements by default for metrics that have phases and SHALL allow showing the "before" measurements alongside.

#### Scenario: Default to after
- **WHEN** the owner opens an alignment metric that has before and after readings
- **THEN** the chart plots the after readings, and the before readings can be switched on

### Requirement: Guarded projection
The system SHALL show a trend projection only when the metric has at least a minimum number of points (default 4, configurable), using a simple linear fit, and SHALL otherwise state that data is insufficient.

#### Scenario: Enough data
- **WHEN** a metric has at least the minimum number of points
- **THEN** the chart shows a projected trend and, where a limit exists in the direction of the trend, the estimated point at which it is reached

#### Scenario: Too few points
- **WHEN** a metric has fewer than the minimum number of points
- **THEN** no projection is shown and the chart indicates insufficient data

### Requirement: Source filtering
The system SHALL allow filtering or distinguishing points by source.

#### Scenario: Filter by source
- **WHEN** the owner selects source "garage scan"
- **THEN** only that source's points are plotted

### Requirement: Smoothing for dense metrics
The system SHALL offer an optional rolling median or average for metrics with many points, SHALL keep the raw points visible behind the smoothed line, and SHALL note that energy efficiency is affected by season.

#### Scenario: Smoothed efficiency
- **WHEN** the owner turns on smoothing for energy efficiency
- **THEN** a smoothed line is drawn over the raw points, which remain visible

#### Scenario: Smoothing off by default for sparse metrics
- **WHEN** the owner opens a metric with only a few points
- **THEN** no smoothing is applied

### Requirement: Date range selection
The system SHALL let the owner choose the range shown (last 3 months, last 6 months, last 12 months or all) and SHALL state the range on the chart.

#### Scenario: Choose a range
- **WHEN** the owner selects the last 6 months
- **THEN** only points in that range are plotted and the range is shown

### Requirement: Compare metrics on one chart
The system SHALL allow overlaying several metrics that share a unit on one chart, each distinguishable.

#### Scenario: Four tyres together
- **WHEN** the owner selects the four tread metrics
- **THEN** one chart shows four distinguishable series on a common axis

#### Scenario: Different units
- **WHEN** the owner tries to overlay metrics with different units
- **THEN** the system refuses and explains that units must match

### Requirement: Context filter
The system SHALL let the owner filter points by measurement context (rest state, state of charge range) and SHALL state how many points the filter hides.

#### Scenario: 12V at rest only
- **WHEN** the owner filters the 12V voltage chart to "at rest"
- **THEN** only at-rest readings are plotted and the chart states how many readings are hidden

### Requirement: Evidence behind a point
The system SHALL show, for any plotted point, its value, date, source, method and a link to the service record and attachment it came from, where they exist.

#### Scenario: Open a point
- **WHEN** the owner selects a point that came from a service record with an attached report
- **THEN** the point's details appear with links to the record and the attachment

### Requirement: Table view
The system SHALL offer a table view of the same data as a chart, with the same filters and range applied.

#### Scenario: Switch to the table
- **WHEN** the owner switches a chart to the table view
- **THEN** the same points are listed with their values, dates and sources

### Requirement: Empty states
The system SHALL show an explanatory message instead of a blank chart when a metric has no points in the selected range.

#### Scenario: No data
- **WHEN** the owner opens a metric with no readings
- **THEN** the chart area states that no readings exist and explains how to record one
