# Connecting an agent

The logbook can be used by an AI agent through [MCP](https://modelcontextprotocol.io) (Model Context Protocol). You say
"I charged 18 kWh at the Network X on the way home, 11,830 km" and your agent records it. The app stays fully usable
without an agent; this is an extra way in.

The agent does the understanding of your words. The app only offers **tools** (recording, correcting, looking things up)
and applies **exactly the same checks as the web screens**. An agent cannot store something the web form would refuse.

## Set it up

1. Start the app (`npm start`, or `npm run serve` once the web screens are built).
2. Open **Agent** in the header (`#/agent`).
3. **Create a token.** It is shown once. Copy it somewhere safe; only a scrambled version is kept, so it cannot be shown
   again. Creating another token replaces it and the old one stops working at once.
4. Choose what the agent may do (see below). The default is **Read only**.
5. Connect your agent to `http://127.0.0.1:3000/mcp`, sending the token as a bearer token. In Claude Code:

   ```
   claude mcp add --transport http vehicle-logbook http://127.0.0.1:3000/mcp \
     --header "Authorization: Bearer <your token>"
   ```

   Other MCP clients need the same two things: the URL, and the header `Authorization: Bearer <your token>`.

The app listens on your own computer only (127.0.0.1). It also refuses any request whose host or origin is not your own
computer, so a web page you happen to visit cannot talk to it.

## Access levels

| Level | The agent can | Default |
| --- | --- | --- |
| **Read only** | look up vehicles, what is due, names, records, trends and analytics | yes |
| **Write without delete** | also record weekly checks, charges and services, attach files, and correct values | |
| **Full** | also delete records | |

A call above the level is refused with a message saying which level it needs. The level is read on every call, so
changing it on the Agent screen applies to the agent's very next request.

## How writes are made safe

- **Warnings stop the write.** If a recording would trigger a warning (an odometer lower than before or jumping,
  a battery level that goes the wrong way, more energy into the battery than out of the charger, a likely duplicate, a VIN
  that does not match), the tool returns the warnings and stores **nothing**. The agent is told to show them to you. Only if you
  accept does it repeat the same call with `confirm: true`. If it changes a value and repeats, the new values are checked again
  and may warn again.
- **Inferred values get a preview.** If the agent guessed a value (a date from "yesterday"), it sets `inferred: true`, gets back the
  record as it would be stored, shows you, and stores it only after you agree.
- **Corrections and deletions take two steps.** The first call returns the current record and what would change (or what would
  be removed) and changes nothing. The agent repeats with `confirm: true` only after you agree. A correction that then
  raises warnings needs `acceptWarnings: true` as well.
- **Everything the agent changes is listed** under *Changes made by the agent* on the Agent screen, with the time, the tool,
  and the record before and after.

## Tools

Look up (read only):

| Tool | What it does |
| --- | --- |
| `list_vehicles` | your vehicles; use a name in other tools (optional when you have one active vehicle) |
| `what_is_due` | overdue, due soon and upcoming items, the value that decided each, and a labelled estimate |
| `lookup_names` | existing keys, metrics, charging sources, work types and providers, so spellings are reused |
| `list_charging_sessions` | sessions, newest first; filter by dates, source, category, type |
| `list_service_records` | visits with work types, next-due values, the garage's readings and documents |
| `list_odometer_readings` | readings with their ids and where they came from |
| `metric_trend` | one measurement over time with unit, limits and where each reading came from |
| `energy_efficiency` | efficiency windows, with the energy figure used, whether corrected, and what was left out |
| `charging_costs` | spend per currency for a date range; sessions without a cost are counted, not treated as free |
| `battery_capacity` | capacity **estimates** from the displayed battery level (not a health reading) |

Record (write level):

| Tool | What it does |
| --- | --- |
| `record_weekly_check` | odometer, optionally battery level and voltages |
| `record_charging_session` | the charger energy, start, duration, odometer, and either the energy into the battery (only if the car shows it) or the battery level before and after (the energy is then worked out), plus optional source and cost |
| `record_service_record` | date, odometer, station, work types with next-due values, notes, cost and the garage's readings |
| `correct_charging_session`, `correct_service_record`, `correct_odometer_reading` | change values (two steps) |
| `attach_file_to_service_record` | store a PDF or photo (up to 20 MB) with a record; the file is stored unchanged and never read |

Delete (full level): `delete_charging_session`, `delete_service_record` (you choose whether its documents go too),
`delete_odometer_reading`. All two steps.

There is no tool that reads or writes arbitrary tables.

Lists hold at most 50 items. A result that has more says `more: true` and gives a `nextCursor`; the agent passes it back to
get the next page.

## Example

> You: I charged at Network X yesterday evening, 14.2 kWh from the charger and the car shows 12.5 kWh added, 45 minutes,
> 11,830 km, cost 1,250 rupees.

The agent looks up the charging source name (`lookup_names`), notices "yesterday evening" is inferred and previews it
(`record_charging_session` with `inferred: true`), you agree, and it repeats with `confirm: true`. The charge now shows on the home screen and in the
charts, and appears in *Changes made by the agent*.

## Trying it without an agent

`npm run smoke:agent` connects to the running app with the same client library agents use and walks through a read, a
refused write and, when the level allows, a recorded charge:

```
AGENT_URL=http://127.0.0.1:3000/mcp AGENT_TOKEN=<your token> npm run smoke:agent
```

## Troubleshooting

- **401 unauthorized**: the token is missing, mistyped, or was replaced. Create a new one and reconnect.
- **"needs Write without delete access"**: raise the level on the Agent screen.
- **403 forbidden**: the request was not addressed to this computer (for example through a proxy or another hostname). Use `127.0.0.1` or `localhost`.
- **The agent invents a spelling**: ask it to use `lookup_names` first; the tool descriptions already tell it to.
