# Connecting an agent

The logbook can be used by an AI agent through [MCP](https://modelcontextprotocol.io) (Model Context Protocol). You say
"I charged 18 kWh at the Network X on the way home, 11,830 km" and your agent records it. The app stays fully usable
without an agent; this is an extra way in.

The agent does the understanding of your words. The app only offers **tools** (recording, correcting, looking things up)
and applies **exactly the same checks as the web screens**. An agent cannot store something the web form would refuse.

## Set it up

1. Start the logbook with Docker (see [Running with Docker](docker.md)). It serves everything, the agent endpoint included, over TLS only.
2. Open **Agent** in the header (`#/agent`).
3. **Create a token.** It is shown once. Copy it somewhere safe; only a scrambled version is kept, so it cannot be shown
   again. Creating another token replaces it and the old one stops working at once.
4. Choose what the agent may do (see below). The default is **Read only**.
5. Make sure the agent's computer **trusts the deployment's certificate** (see the next section), then connect your agent to
   `https://logbook.home.arpa:8443/mcp` (or `https://localhost:8443/mcp`), sending the token as a bearer token. In Claude Code:

   ```
   claude mcp add --transport http vehicle-logbook https://logbook.home.arpa:8443/mcp \
     --header "Authorization: Bearer <your token>"
   ```

   Other MCP clients need the same two things: the URL, and the header `Authorization: Bearer <your token>`.

The TLS port is published on your own computer only unless you open it to the network. The app also refuses any request whose
host or origin is not one it knows, so a web page you happen to visit cannot talk to it. Both the encryption and the token are
required: the token proves who is calling, and TLS keeps it, and your records, from being read on the way.

## Trusting the certificate

An agent host checks the server's certificate, as a browser does. The deployment makes its certificate with its own small certificate
authority, so each agent host has to be told to trust that authority's **root certificate**. Export it once:

```
docker compose cp caddy:/data/caddy/pki/authorities/local/root.crt ./logbook-root.crt
```

Then do one of these, depending on the host:

- **Trust it in the operating system** (the steps for macOS, Windows and Linux are in [Running with Docker](docker.md)). Hosts that use
  the system's trust store then work with no further setting.
- **Point the host's runtime at the file.**
  - **Node.js hosts, including Claude Code:** start them with `NODE_EXTRA_CA_CERTS=/full/path/logbook-root.crt` in the environment. This is
    what `npm run smoke:agent` (the MCP client library) uses.
  - **Codex:** start it with `CODEX_CA_CERTIFICATE=/full/path/logbook-root.crt` (Codex's documented setting; `SSL_CERT_FILE` is its
    fallback). Add the server with the token held in an environment variable, so it is not written to a file:
    `export LOGBOOK_AGENT_TOKEN=<your token>` then
    `codex mcp add vehicle-logbook --url https://logbook.home.arpa:8443/mcp --bearer-token-env-var LOGBOOK_AGENT_TOKEN`.
  - **Python hosts:** the equivalents are `SSL_CERT_FILE` or `REQUESTS_CA_BUNDLE`, which have not been tested.

  The project's owner has connected **Claude Code and Codex** this way, both working (versions were not recorded). The environment variable
  has to be set in the shell that starts the host. Other hosts have not been tried.

If a host cannot be made to trust the root, **do not switch certificate checking off** (for example `NODE_TLS_REJECT_UNAUTHORIZED=0`):
that removes the protection the encryption is for, since anything on the path could then pretend to be the logbook. Use another host.
Installing the root lets that computer trust anything the deployment's authority signs, so install it only on computers you control.

Running the app directly for development (`npm start`) serves plain HTTP on `http://127.0.0.1:3000/mcp`, on your computer only. That is
for development; use the Docker deployment for real use.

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

`npm run smoke:agent` connects to the running app with the same client library agents use, with certificate checking on, and walks
through a read, a refused write and, when the level allows, a recorded charge:

```
NODE_EXTRA_CA_CERTS=./logbook-root.crt AGENT_TOKEN=<your token> npm run smoke:agent
```

It connects to `https://localhost:8443/mcp` unless you set `AGENT_URL` (for a development run: `AGENT_URL=http://127.0.0.1:3000/mcp`).
Without the root it stops with a message saying the certificate is not trusted and how to fix it.

## Troubleshooting

- **401 unauthorized**: the token is missing, mistyped, or was replaced. Create a new one and reconnect.
- **"needs Write without delete access"**: raise the level on the Agent screen.
- **A certificate error ("unable to verify", "self-signed certificate in chain", "UNABLE_TO_GET_ISSUER_CERT_LOCALLY")**: the agent host does
  not trust the deployment's root certificate yet; see *Trusting the certificate*.
- **403 forbidden or 421 "Misdirected request"**: the request was addressed to a name the deployment does not answer to. Use `logbook.home.arpa`,
  `localhost`, or a name you added in `LOGBOOK_HOSTS`.
- **The agent invents a spelling**: ask it to use `lookup_names` first; the tool descriptions already tell it to.
