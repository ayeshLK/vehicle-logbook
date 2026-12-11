# Proposal

## Why

The Battery tile on Home shows the most recent odometer reading that carries a battery level. Weekly checks, manual readings and service visits can carry one; a charging session cannot. When the owner logs a charge, its "battery level after" is stored on the charge but never reaches the tile, which keeps showing the last weekly check, possibly days old, while the odometer beside it has moved on. This has been so since the first version: the charge's odometer reading is created without a level, and the specification never said a charge should update the displayed battery level.

## What Changes

- The system works out the vehicle's **latest known battery level** from two sources, taking whichever is newer: the newest odometer reading that carries a level, and the newest charging session's battery level after charging, dated when the charge ended (its start plus its duration).
- The Home screen's Battery tile and the vehicle cards use it, so a charge just logged shows its level and "as of" time. An edited charge, and charges already saved, are covered with no data change.
- The agent's odometer reading list returns the same latest battery level, so both entrances agree.
- Nothing is stored or migrated, and the efficiency, capacity and other analytics do not change: they already read a charge's levels from the charge itself.

Out of scope: storing a battery level on a charge's own odometer reading or adding a reading at the end of a charge (the analytics already treat a charge's reading as carrying both levels, so a second one would double count), a battery-level history chart, and any change to how the analytics read levels.

## Capabilities

### New Capabilities
<!-- None. -->

### Modified Capabilities
- `vehicle-odometer`: adds the requirement that the latest known battery level is taken from readings and charging sessions, newest first. The existing "State of charge on a reading" requirement is unchanged.

## Impact

- **Application core:** a small pure function and a service method for the latest battery level.
- **Web interface:** Home and the vehicle cards show it (same fields, new source); no screen change.
- **Agent interface:** one extra field on the odometer reading list result.
- **Data:** none.
- **Documentation:** the usage guide's description of the Battery tile.
