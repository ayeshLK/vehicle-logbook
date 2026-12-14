# Using the logbook

A personal logbook for your electric vehicle: charges, weekly checks, garage visits, what is due, and how the battery and
efficiency are trending. It runs on your own computer and keeps everything in a folder you control.

## Start it

```
npm install          # once
npm start            # builds the screens and starts the app
```

Open **http://127.0.0.1:3000** in your browser. This is the development setup (plain HTTP, on your own computer only); for real use run it with
Docker and open **https://localhost:8443** (see [Running with Docker](docker.md)). The app answers only to your own computer. Your data lives in `./data`
(change it with `DATA_DIR=/some/folder npm start`). Stop it with Ctrl+C. See `docs/portability.md` for backups and
`docs/agent.md` for letting an AI agent record things for you.

It works on a laptop and on a phone browser. On a phone, open the same address from a computer on your network only if you
have deliberately set the app up to be reachable that way; by default it is not.

## First run

On a fresh install you see **Add your vehicle**. Give it a name, year, make and model. Optional but useful:

- **Battery capacity (kWh)**, the rated size. It lets the app estimate efficiency before it has learned your real capacity.
- **VIN**, which is checked against the VIN on garage reports.
- **Distance unit**, kilometres or miles. It is chosen once per vehicle and cannot be changed after data is recorded.

Moving from another installation? Use **Import a full export** on that page instead (see `docs/portability.md`).

## Your vehicles

The first screen is a card for each vehicle: odometer, battery level, the most urgent thing due and the last charge. A red
number means something is overdue or due soon. Click a card to open it; the **‹ vehicle name** button at the top returns here.
Sold or retired vehicles stay under their own heading with their history intact. **Add a vehicle** is the dashed card.

## What to record, and when

| When | What | Screen |
| --- | --- | --- |
| About once a week | Odometer, and if you like the battery level and 12V battery voltage | **Weekly check** |
| Every charge | Duration, energy supplied, energy into the battery, odometer | **Log a charge** |
| After a garage visit | The visit, what was done, the garage's readings and documents | **Service** > **Record a service** |

Only the odometer is required in a weekly check; everything else is optional, and a voltage reading is more useful when you say
whether the car was at rest.

### Log a charge

Required: when it started, the duration, the odometer, **Home or public**, **AC or DC**, the **energy supplied** (the kWh the
charger says it supplied, like litres at a petrol pump; it is what you pay for, and slightly more than reaches the battery, because some is lost as heat), and the **battery level before and after** (the percentages the car shows).

Most cars show only a percentage and no energy, so the energy that reached the battery is **worked out** from the two levels and
the battery's rated capacity (for example 32% to 85% of a 60.5 kWh battery is about 32 kWh) and marked "from battery level" (shown
with a ≈). If your car does show the energy added, enter it under *Add cost, energy into the battery and other details* and it is
used as given. Because a worked-out figure is not a measurement, it is **not** used for the battery capacity estimate or for
charging efficiency (both would just return the rated capacity); the app says so, and shows **charger energy per 1% of battery**
instead (see below). The vehicle needs its rated battery capacity set for this to work: add it under **Vehicle details** on the home screen (the charge form links there if it is missing). Under **Add battery level, cost and other details** you can give the source ("Home wallbox", a network name),
the cost and the peak power. Type a source name you used before and it is suggested.

### See and edit your charges

**Home** shows only the last five charges. To see them all, choose **See all charges** on that tile (or on the **Log a charge** screen). The
**Charges** screen lists every charge of the selected vehicle, newest first, 25 at a time; choose **Show more** for the rest.

To correct one, choose **Edit** on it. The same form opens, filled with what was saved, with every detail open. Change what is wrong, then
choose **Save changes**; **Cancel** leaves the charge as it was. Coming back to the list, the charge you edited is highlighted.

- **Only what you change is saved.** If you press **Save changes** with nothing changed, you are told there is nothing to save. Clearing an
  optional box (cost, peak power, temperature, a battery level, the place) clears that value.
- **The same checks as logging apply.** If something looks off (for example an odometer lower than an earlier reading), nothing is saved yet and
  you can go back and fix it or save anyway. A message about a value appears beside that value.
- **Energy into the battery.** If your car shows only a percentage, that box starts empty and the energy stays *worked out from the battery
  levels*; change a level and it is worked out again. Type an energy only if your car shows one: it is then recorded as measured. If you empty
  a measured energy, it is worked out from the levels instead (which need to be filled in).
- **Everything that depends on the charge follows:** the odometer history, charging efficiency and the battery capacity estimate.

Deleting a charge is not available from the screens yet.

### Record a service

Date, odometer, service station and at least one thing that was done. Tap the work types that apply (service, wheel
alignment, anything you add). For each one, give the garage's **next due** odometer and/or date: that is what fills **What's due**
on the home screen. Then add the garage's readings (12V and pack voltage, min and max cell voltage, tyre depths, alignment values
with before and after) and attach the PDF or photos they gave you. Voltage readings are charted automatically.

### Edit a service visit

If a saved visit has something wrong in it, open **Service** and choose **Edit** on that visit. The same form opens, filled with what was
saved. Change what is wrong, then choose **Save changes**; **Cancel** leaves the visit as it was.

- **What you can change:** the date, odometer, service station, what was done and its next-due values, the battery level, notes, job number,
  advisor, technician, the VIN on the report, and the cost. Clearing a box that is optional clears that value.
- **The garage's readings:** change a value or unit, add a reading with **+ Add a reading**, or remove one with **×**. When you change a
  reading's value, the earlier value is kept (it is not shown on screen yet).
- **Only what you change is saved,** and it is saved all together or not at all: if any part is refused, nothing at all changes. If you
  press **Save changes** with nothing changed, you are told there is nothing to save.
- **The same checks as recording apply.** If something looks off (for example an odometer lower than an earlier reading), nothing is saved
  yet and you can go back and fix it or save anyway. A message about a value appears beside that value.
- **What's due, the odometer history and the charts follow** the corrected visit.
- **Not available here yet:** adding or removing the documents attached to a visit, and deleting a visit. The documents stay as they are.

### Warnings

If something looks wrong (an odometer lower than before, a jump bigger than plausible, more energy into the battery than out of
the charger, a probable duplicate, a VIN that does not match), nothing is saved yet. You see what looks off and can **go back
and fix it**, or **save anyway** if it is right. A saved-anyway record is marked as confirmed.

## The screens

- **Home**: odometer, battery level (the newest of your last weekly check or other reading and the level at the end of your last charge, so a charge you just logged shows its level after charging; the "as of" time says which), what is due, efficiency, battery health estimate, recent charges. *What's due* shows each
  item's status (overdue, due soon, upcoming), how far it is, whether the distance or the date decided it, and, labelled as an
  estimate, roughly when you will reach it at your recent pace.
- **Weekly check / Log a charge / Service**: described above. **Service** also lists every visit with its readings and documents, and lets you edit one.
- **Charges**: every charge, newest first, with **Edit** on each. Reached from **See all charges** on Home.
- **Trends**: one chart per measurement. See *Reading the charts* below.
- **Insights**: efficiency, battery capacity, charging efficiency and power, cell voltage spread, costs and a month-by-month table.
- **Data**: export, import, backups, the integrity check. **Agent**: access for an AI agent. **Settings**: the thresholds.

### Keyboard (on a laptop)

**H** home, **W** weekly check, **C** log a charge, **S** service, **T** trends, **I** insights. They are ignored while you are
typing in a field. The **Auto / Light / Dark** button at the top follows your system or overrides it.

## Reading the charts (Trends)

Pick a measurement; each dot is one reading.

- **Axis**: odometer or date. Readings with no odometer are left out of the odometer view, and it says how many.
- **Range**: 3, 6, 12 months or all. **Source**: your own checks or garage reports. Alignment readings show "after" by default,
  with a box to also show "before".
- **Car state / Battery from-to**: for example show the 12V voltage only when the car was at rest. The chart says how many readings
  the filter hides, because a reading taken with the car on is not comparable.
- **Smooth**: a rolling median over the raw dots, offered once there are enough readings.
- **Dashed lines** are limits. A **dotted line** is a straight-line projection, shown only with enough readings (4 by default),
  with an estimate of when a limit would be reached. It is a rough guide, not a prediction.
- **Click a dot** to see where it came from: the value, date, odometer, source and, for a garage reading, a link to the visit and
  its documents. **Chart | Table** switches between the picture and the same data as a table.
- **Compare** overlays measurements that share a unit (for example all four tyre depths). Different units are refused.

## Understanding the efficiency numbers

- **Battery-side** is the energy the car used, per 100 km: your driving efficiency.
- **Charger-side** adds the energy lost while charging: what the electricity actually cost you.
- A figure is **Corrected** when it accounts for the change in the battery level between the two odometer readings, which needs a
  battery level at both ends and a known capacity. Otherwise it is **Uncorrected**, with the reason.
- Single windows are noisy and depend on the season, so read the month-by-month table for the steadier picture.
- **Battery capacity** is an **estimate** worked out from charges that moved the displayed battery level by enough, using the
  energy the car says went in. It is not a state-of-health reading, because the displayed level is rounded. If your car shows no
  energy, there is no capacity estimate; use **charger energy per 1% of battery** instead: how much the charger delivers for each
  percentage point. If it creeps up over months, the battery is holding less or charging is less efficient (the two cannot be told
  apart). Charges that raised the level by under 30 points are left out.

## Costs

The Insights screen reports charging cost (total, per kWh of charger energy, per km) and maintenance cost over a range. A charge or
service with no cost recorded is counted separately and left out, never treated as free; a service recorded as costing 0 is a
free service and counts. The running cost per km includes charging and maintenance only, and says so; it does not include insurance,
tax or the purchase price.

## Settings

The thresholds that decide when the app warns you (odometer jump per day, duplicate tolerances, the minimum battery change for a
capacity estimate, when something is "due soon", and more). Each shows its default and what it does. Change one if it warns
too often or too rarely, or put it back with **Use the default**. An invalid value is refused with the reason.

## Looking after your data

Backups run automatically every 24 hours while the app is open and are verified. **Copy the backup folder somewhere off this
computer now and then.** You can download a full export or spreadsheets at any time. Everything is explained in
`docs/portability.md`.

## If something looks wrong

- **"The request did not get through"**: the browser got no answer, which is not the same as the app being down (a healthy container can still
  show it after the computer has slept for days, or after the logbook was restarted or upgraded while the page was open). Reload the page and try
  again. If it keeps failing, restart the logbook (`docker compose restart`; your records are in volumes and are not touched). Before restarting, note
  the browser's error code (the Network tab) and run `docker compose logs --tail 100 caddy logbook`, so the cause can be found.
- **A warning you did not expect**: read what it says; it names the earlier record it is comparing with.
- **A chart or tile says there is not enough data**: it says what is missing (for example a battery level, or at least 4 readings).
- **A document will not attach**: PDF, JPEG, PNG and HEIC up to 20 MB are accepted.
- **Check the data itself**: **Data** > **Run the check**.
