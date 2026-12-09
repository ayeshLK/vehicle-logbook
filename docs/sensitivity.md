# How sensitive are the thresholds?

The app has 14 settings that decide when it warns you, when it calls something "due soon", and how it estimates things (the
Settings screen lists them with their defaults). This page says which ones matter, which are forgiving, and what to look for
once you have real data.

**What this is, and what it is not.** `npm run sensitivity` simulates data where the truth is known, sweeps each threshold,
and measures how often it raises a false alarm on good data and how often it catches a real mistake. It runs the app's real rule
functions. The full tables are in [`sensitivity-tables.md`](sensitivity-tables.md) (regenerate them any time; they are the same
every run). **The results are only as good as the noise I assumed**: how coarsely the car rounds its battery level, how accurate
its energy meter is, and how you drive. They tell you which settings are fragile and what to watch for. They do **not** tell you
the right value for your car; that needs your real records (task 10.3).

## Assumptions behind the numbers

| Thing | Assumed |
| --- | --- |
| Battery level shown by the car | Whole percentages (rounding error up to half a point at each end) |
| Energy into the battery (car's figure) | Accurate to ±2% (1σ) unless a table says otherwise; charging app figures rounded to 0.01 kWh |
| Charging loss | AC about 86 to 91%, DC about 92 to 96% |
| Driving | Weekdays about 40 km, weekends about 60, 1.5% of days a long trip of 300 to 900 km |
| Recording habits | A weekly odometer check (skipped 12% of weeks), plus a reading with every charge |
| Battery capacity | 59 kWh, falling 3% a year in the drift test |

Not modelled: a systematic bias in the car's energy meter, the battery level being non-linear near full or empty, seasonal
swings in consumption, and charging sessions with a different pattern from the one above. Each of these could move a result.

## The short version

| Setting | Default | Verdict | What the simulation says |
| --- | --- | --- | --- |
| `batteryAboveChargerTolerancePercent` | 2 | **Forgiving** | Practically no false alarms unless the car's energy figure is off by 4% or more; catches swapped figures 99% of the time. Fine up to 5%. |
| `odometerJumpCeilingPerDay` | 1000 | **Forgiving** | 0.6% of genuine readings flagged (nearly all a charge logged within an hour or two of a reading, after a drive of 40 km or more). Catches an extra digit or a wrong ten-thousands digit every time. A wrong thousands digit is caught only a third of the time and a hundreds digit rarely, **at any ceiling**: a jump check cannot see small slips. A reading *lower* than the last is always caught. |
| `staleOdometerDays` | 14 | **Forgiving** | For weekly checking it marks a distance as possibly out of date 1.5% of the time. 7 would nag 12% of the time. |
| `efficiencyMinWindowDistance` | 50 | **Sensible** | Below about 30 km a window's value is unreliable (battery-level rounding is a big share of the energy used); at 50 the typical error is about 3.5%, at 100 about 2%. Raise it only if the figures look jumpy. |
| `capacityMinSocChangePoints` | 30 | **Forgiving, may be loosened** | Lowering to 20 lets 73% of charges count instead of 57% with almost the same accuracy (1.2% vs 1.1% when the meter is good). The simulation ignores the battery level being non-linear near the ends, so keep 30 until real estimates show how much they scatter. |
| `capacityEstimatesForCorrection` | 5 | **Low stakes** | Using more estimates smooths the number (1.2% typical error with 5, 0.7% with 15) at almost no lag, because capacity changes slowly. Mostly matters if you have few qualifying charges. |
| `dueEstimateWindowDays` / `…MinReadings` | 30 / 3 | **Depends on how steady your driving is** | A longer window is more accurate when usage is steady (about 6 days off at 30 days, 3 at 60, for an item about five weeks away) but slower to notice a change such as a holiday. A 4-reading minimum with a 14-day window gives no estimate at all with weekly readings. |
| `cellSpreadSocTolerancePoints` | 10 | **Depends on your pack** | If the spread barely depends on charge level, the tolerance hardly matters and 15 to 20 would give more comparable pairs. If it depends strongly, the default is a fair middle (about 5 mV of fake change against 3 mV of noise). Only 27% of random pairs are comparable at 10. |
| `duplicateSessionStart…` / `…Energy…` | 30 min / 2% | **Worth a decision** | A genuine session is almost never flagged (0.6%), and the same charge entered twice from one source is always caught. But a charge entered once from the app and once from the car, with clocks differing up to 45 minutes, is caught only 56% of the time. 45 min / 4% catches all of those for 2% false alarms. |
| `projectionMinPoints` | 4 | **Not the binding rule** | See below. |
| `dueSoonDistance` | 1000 | **Set it by how much you drive** | It gives about 25 days of notice at 40 km a day, 10 at 100. About 30 days times your daily distance matches the 30-day date threshold. |
| `dueSoonDays` | 30 | A policy choice | Not simulated: it depends only on how long you need to book a garage. |

## Details worth knowing

**The jump check cannot catch every typo.** It catches mistakes that imply an impossible distance per day. A hundreds-digit
slip looks like ordinary driving, so no ceiling will flag it; only looking at the figure you typed will. The "lower than the
previous reading" check is separate and always on.

**Duplicates are a cost trade-off.** A false alarm costs you one click ("save anyway"). A missed duplicate silently doubles a
charge's energy and cost in every report. That argues for a wider net if you do record the same charge from two places. Whether
you do, and how far apart the two clocks drift, is exactly what only your own use will show.

**The projection guard matters more than the minimum.** A projection is only offered when the crossing falls within one more
span like the data already seen. With weekly readings of a battery 190 days from its limit, the app offers a crossing in about
1% of cases at 4 readings, 3.5% at 8, 22% at 12 and almost always at 20, and the early ones are mostly wrong (the date is off by
50% or more until about 12 readings). The false-alarm rate on a flat battery is near zero throughout. So the number to watch is
how much data a chart has: roughly a date can be believed once the readings cover about half the time to the crossing. If a
projection ever looks overconfident on real data, raise the minimum to 10 or 12 for weekly readings.

**Efficiency windows come in steps.** Because the battery level is whole percentages, a window's energy changes in jumps, so the
error is not smooth: 20 km can be luckier than 30 km. This is why short windows are merged and why the monthly table is the
steadier view.

**Capacity noise is mostly meter noise.** With a good meter, whole-percentage rounding alone gives about 1% error per estimate at
the default; with a 2% meter it is about 2%. Taking the median of 5 brings that to about 1.2%.

## What to look for with real data

Try the defaults first, and change a setting only when you see the symptom:

| If you notice… | Look at |
| --- | --- |
| "Possible duplicate" warnings on charges that really are different, or none when you entered one twice | The duplicate time and energy tolerances |
| Frequent "jump" warnings right after you log a charge soon after a reading | It is the one-hour floor on the elapsed time, not the ceiling: raising the ceiling hides real errors; consider just confirming |
| The battery-above-charger warning on genuine charges | Whether your car's energy figure runs high; raise the tolerance toward 5, not past it |
| Few or no battery capacity estimates | `capacityMinSocChangePoints` (try 20) |
| A capacity estimate that jumps around from charge to charge | The number of estimates used (try 9 or 15), and whether your car's energy figure is biased |
| "Due soon" appearing too late to book a service | `dueSoonDistance` (about 30 days times your daily distance) |
| A projection that looks confident from very few readings | `projectionMinPoints` (10 to 12 for weekly readings) |
| Cell spread points marked "not comparable" almost every time | `cellSpreadSocTolerancePoints`, after checking how much your own spread moves with the battery level |

Change one setting at a time and give it a few weeks of use. Every setting has a **Use the default** button on the Settings screen.

## Re-running it

```
npm run sensitivity
```

Rewrites `docs/sensitivity-tables.md` (about five seconds). To test a different assumption, change the noise at the top of an
experiment in `scripts/sensitivity.mts` and run it again.
