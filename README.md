# Vehicle Logbook

A personal logbook for your electric vehicle. Record charges, weekly checks and garage visits; see what is due, how efficiently
you drive, and how the battery is trending. It runs on your own computer and keeps everything in a folder you control: no
account, no cloud.

- **Charges and checks:** log a charge from the charger's figure and the battery percentage before and after, plus a quick
  weekly odometer check with optional 12V and pack voltages.
- **Service history:** record what the garage did, the next-due odometer or date for each job, their readings (voltages, tyre
  depths, alignment before and after) and their documents.
- **What's due:** overdue, due soon and upcoming items, with an estimate of when each will fall due.
- **Trends and insights:** charts with limits, projections, comparison and a table view; efficiency (battery-side and
  charger-side), charging power, cell voltage spread and costs, month by month.
- **An AI agent can help:** connect an agent over MCP and tell it "I charged at Network X, 32% to 85%". It uses the same checks
  as the screens, asks you to confirm anything doubtful, and lists everything it changed.
- **Your data stays yours:** full export in a plain documented format, spreadsheets, verified automatic backups, restore and an
  integrity check.

It works on a laptop and in a phone browser, in light or dark.

## Quick start

To run it for real, use [Docker](#with-docker) below, which serves everything over HTTPS. This section runs the app directly, as a
**development** setup: plain HTTP, on this computer only. You need [Node.js](https://nodejs.org) 26 or newer (the current LTS line).

```
npm install
npm start
```

Then open **http://127.0.0.1:3000** (development only; it is not encrypted, which is fine because it never leaves this computer) and add your vehicle. Your data is kept in `./data` (set `DATA_DIR` to put it elsewhere).
To look around with sample data first:

```
npm run seed:demo
npm run demo
```

The demo uses its own folder (`./demo-data`) and never touches your real data.

### With Docker

```
curl -fsSLO https://raw.githubusercontent.com/ayeshLK/vehicle-logbook/main/docker-compose.yml
docker compose up -d
```

This starts the logbook with **HTTPS** in front of it (Caddy), and HTTPS is the only way in: open **https://localhost:8443** (your
browser warns until you trust the certificate once), or, once the name is set up, **https://logbook.home.arpa:8443**. There is no
plain-HTTP port. See [Running with Docker](docs/docker.md) for the name, the certificate and agents. That file pulls the ready-made release image (Intel/AMD and ARM), so there is nothing to build, and your records are
kept in Docker volumes, backups included, and survive upgrades. To build from source instead, use `docker-compose-dev.yml`; see
[Running with Docker](docs/docker.md).

## Security: it is for your own computer

By default the app has no sign-in. It listens only on `127.0.0.1` and refuses any request that is not addressed to your own
computer, so a web page you visit cannot reach it. Extra names it answers to are listed in `ALLOWED_HOSTS`; while the app is reachable
from this computer only, they need no password. To use it from a phone or another device, set `LOGBOOK_PASSWORD`: the app refuses to
start if it is open to a network and answers to extra names without one. **It also refuses plain HTTP for any name other than this
computer's own**: it must be served over HTTPS. The Docker setup does
this for you (see [Running with Docker](docs/docker.md)). The agent endpoint is separate and needs a token you create on the **Agent**
screen.

## Documentation

| | |
| --- | --- |
| [Using the logbook](docs/usage.md) | What to record, every screen, reading the charts and efficiency numbers |
| [Running with Docker](docs/docker.md) | The image, the compose file, volumes, backups, upgrading |
| [Building, testing and releasing](docs/releasing.md) | The CI checks, commit style, how a release is made and published |
| [Connecting an agent](docs/agent.md) | Setting up MCP, access levels, the tools and how writes are made safe |
| [Export, import and backups](docs/portability.md) | Taking your data out, restoring, moving to another database |
| [Threshold sensitivity](docs/sensitivity.md) | Which settings matter and what to look for with real data |
| [Data conventions](docs/data-conventions.md) and [stack](docs/stack.md) | How the data is stored and why these technologies |

## Configuration

Set these as environment variables when starting the app.

| Variable | Default | Meaning |
| --- | --- | --- |
| `DATA_DIR` | `./data` | Where the database, documents and backups live |
| `PORT` | `3000` | Port to listen on |
| `HOST` | `127.0.0.1` | Address to listen on (see the security note before changing it) |
| `BACKUP_EVERY_HOURS` | `24` | Hours between automatic backups; `0` turns them off |
| `BACKUP_KEEP` | `7` | How many verified backups to keep |
| `BACKUP_DIR` | `<DATA_DIR>/backups` | Where backups go |
| `LOGBOOK_PASSWORD` | none | Turns on sign-in (at least 12 characters); or `LOGBOOK_PASSWORD_FILE` for a file holding it |
| `ALLOWED_HOSTS` | none | Extra host names the app answers to. If the app is open to a network (see `LOGBOOK_PUBLISH_ADDRESS`), it refuses to start with this set unless a password is set |
| `LOGBOOK_PUBLISH_ADDRESS` | the `HOST` address | The address the app is published or bound on, as far as the sign-in rule is concerned. The Docker setup fills it from `LOGBOOK_BIND`. A loopback address (`127.0.0.1`, `::1`, `localhost`) means this computer only |
| `TRUST_PROXY` | none | `true` only behind a reverse proxy that sets `X-Forwarded-For` and `X-Forwarded-Proto` (the Docker setup does) |
| `ALLOW_PLAIN_HTTP` | none | `true` allows plain HTTP under non-local names, only for a network you fully trust; not recommended |

Command-line tools for export, import, backup, restore and the integrity check:
`npm run logbook` prints the commands (see [Export, import and backups](docs/portability.md)).

## Development

```
npm test               # the whole test suite
npm run typecheck      # server and core
npm run typecheck:web  # the web screens
npm run dev:web        # the web screens with live reload (run `npm run serve` alongside)
npm run build          # compile the server to dist/ (what the Docker image runs)
```

The code is split so the rules do not depend on how they are reached: `src/core` holds the domain rules and knows nothing about
the web, the database or the agent; `src/data` is the only place that touches SQLite; `src/adapters` carries the web and agent
interfaces. A test enforces that layering. Other scripts: `npm run sensitivity` (threshold sensitivity on simulated data),
`npm run notices` (regenerate third-party notices) and `npm run license:headers` (add the licence header to a new file).

## Licence

Copyright 2026 Ayesh Almeida. Licensed under the [Apache License, Version 2.0](LICENSE). Third-party libraries and their
licences are listed in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
