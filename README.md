# Vehicle Logbook

[![CI](https://github.com/ayeshLK/vehicle-logbook/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/ayeshLK/vehicle-logbook/actions/workflows/ci.yml)
[![Version](https://img.shields.io/github/package-json/v/ayeshLK/vehicle-logbook)](https://github.com/ayeshLK/vehicle-logbook/releases)
[![Container image: ghcr.io, linux/amd64 and arm64](https://img.shields.io/badge/ghcr.io-linux%2Famd64%20%7C%20arm64-2496ED?logo=docker&logoColor=white)](https://github.com/ayeshLK/vehicle-logbook/pkgs/container/vehicle-logbook)
[![Node.js version](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2FayeshLK%2Fvehicle-logbook%2Fmain%2Fpackage.json&query=%24.engines.node&label=node&logo=nodedotjs&logoColor=white)](https://nodejs.org)
[![Licence: Apache-2.0](https://img.shields.io/github/license/ayeshLK/vehicle-logbook)](LICENSE)

A personal logbook for your electric vehicle. Record charges, weekly checks and garage visits; see what is due, how efficiently
you drive, and how the battery is trending. It runs on your own computer and keeps everything there, under your control: no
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

Run it with Docker. Everything is served over HTTPS, and your records are kept in Docker volumes.

**You need** [Docker](https://docs.docker.com/get-docker/) with Compose 2.23 or newer (check with `docker compose version`). It has been
run on macOS with Apple silicon and, in automated tests, on Linux (Intel); **Windows has not been tested.** This quick start runs the
logbook on the computer you browse from; for a server or another device, see [Running with Docker](docs/docker.md).

1. **Make a folder for the setup** and go into it. Run every later command from there.

   ```
   mkdir ~/logbook && cd ~/logbook
   ```

2. **Download the compose file** (it names one exact release of the logbook). On Windows PowerShell, use `curl.exe`.

   ```
   curl -fsSLO https://github.com/ayeshLK/vehicle-logbook/releases/latest/download/docker-compose.yml
   ```

3. **Give this computer the logbook's name**, once (it needs administrator rights):

   ```
   grep -q logbook.home.arpa /etc/hosts || echo '127.0.0.1 logbook.home.arpa' | sudo tee -a /etc/hosts
   ```

   On Windows, see [Running with Docker](docs/docker.md). If you skip this, or cannot do it, use **https://localhost:8443** everywhere
   below instead of **https://logbook.home.arpa:8443**. Both work, but they are different sites to a browser (sign-in and your selected
   vehicle are remembered per address), so pick one and stay on it.

4. **Start it.**

   ```
   docker compose up -d
   ```

5. **Open https://logbook.home.arpa:8443** and add your vehicle. Your browser warns that the connection is not private until you trust the
   certificate once; that is expected on a first run, and [the guide](docs/docker.md) shows how. There is no plain-HTTP address.

The folder holds only the compose file and, later, a `.env` file for settings such as a password. **Your records are not in it:** they live in
Docker volumes and survive upgrades and `docker compose down`. Never run `docker compose down -v`, which deletes them. Take backups as
described in the guide, and copy them off this computer. Don't edit the compose file: put settings in `.env`.

For the name on other devices, the certificate, a password, agents and backups, see [Running with Docker](docs/docker.md).

## Upgrading

Already running the logbook? Your records stay where they are, and **the database upgrades itself** the first time the new version starts:
there is nothing to migrate by hand. But **running `docker compose up -d` again does not upgrade you**, because the compose file you
downloaded names one exact release. To move to a newer one, from the folder that holds the compose file:

```
docker compose exec logbook logbook backup
curl -fsSLO https://github.com/ayeshLK/vehicle-logbook/releases/latest/download/docker-compose.yml
docker compose pull
docker compose up -d
```

That takes a verified backup first, downloads the new compose file (it names the new release), fetches the new image and replaces the
containers. Your records, documents and the certificate you trusted are in Docker volumes, so they carry over and you don't trust the
certificate again. Anything you have to change for a particular release (a new setting, say) is in that release's notes, so read them
before upgrading. If an upgrade fails, restore the backup you just took ([Export, import and backups](docs/portability.md)).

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

To work on the logbook, or to run it from source, you need [Node.js](https://nodejs.org) 26 or newer (the current LTS line). This runs the
app directly as a **development** setup: plain HTTP on this computer only (it never leaves the computer, so it is not encrypted), which
is not how it is meant to be used day to day.

```
npm install
npm start              # then open http://127.0.0.1:3000; data is kept in ./data (set DATA_DIR to change it)
```

To look around with sample data first, which uses its own `./demo-data` folder and never touches your real data:

```
npm run seed:demo
npm run demo
```

To run your changes the way users do, in containers with HTTPS, build from source with the development compose file:

```
docker compose -f docker-compose-dev.yml up -d --build
```

Other commands:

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
