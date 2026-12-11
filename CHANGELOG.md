# Changelog

## [0.4.2](https://github.com/ayeshLK/vehicle-logbook/compare/vehicle-logbook-v0.4.1...vehicle-logbook-v0.4.2) (2026-12-11)


### Documentation

* let Claude Code read AGENTS.md ([#34](https://github.com/ayeshLK/vehicle-logbook/issues/34)) ([d2d078c](https://github.com/ayeshLK/vehicle-logbook/commit/d2d078cfb7cc01d7b8e342637fe6847131f62816))

## [0.4.1](https://github.com/ayeshLK/vehicle-logbook/compare/vehicle-logbook-v0.4.0...vehicle-logbook-v0.4.1) (2026-12-11)


### Bug fixes

* call the charge energy field 'Energy supplied' and explain it ([#30](https://github.com/ayeshLK/vehicle-logbook/issues/30)) ([af0bb50](https://github.com/ayeshLK/vehicle-logbook/commit/af0bb50439f63f29e5d324fde411e82251e43844))
* show the latest battery level after a charge on Home ([#32](https://github.com/ayeshLK/vehicle-logbook/issues/32)) ([c2f8b4f](https://github.com/ayeshLK/vehicle-logbook/commit/c2f8b4f72b81398fcd1e51520c6e5cb8d821f10f))


### Documentation

* add AGENTS.md for coding agents ([#29](https://github.com/ayeshLK/vehicle-logbook/issues/29)) ([f03534b](https://github.com/ayeshLK/vehicle-logbook/commit/f03534bc8192f3e0d2c5606949befb1add4f5973))

## [0.4.0](https://github.com/ayeshLK/vehicle-logbook/compare/vehicle-logbook-v0.3.0...vehicle-logbook-v0.4.0) (2026-12-11)


### Features

* edit a charging session from the screens ([#26](https://github.com/ayeshLK/vehicle-logbook/issues/26)) ([68cfbbf](https://github.com/ayeshLK/vehicle-logbook/commit/68cfbbf304fec3001b7d351e72bc20bc3bc4cef4))
* edit a saved service visit and its readings from the Service screen ([#22](https://github.com/ayeshLK/vehicle-logbook/issues/22)) ([002ae09](https://github.com/ayeshLK/vehicle-logbook/commit/002ae09b7eb112bd302bb1df63c44690c6500fd0))


### Documentation

* explain upgrading in the README ([#28](https://github.com/ayeshLK/vehicle-logbook/issues/28)) ([1d55bfd](https://github.com/ayeshLK/vehicle-logbook/commit/1d55bfd847787e96f6cfd7453378797f92fb706d))

## [0.3.0](https://github.com/ayeshLK/vehicle-logbook/compare/vehicle-logbook-v0.2.0...vehicle-logbook-v0.3.0) (2026-12-10)


### ⚠ BREAKING CHANGES

* serve the deployment over TLS only, with the name logbook.home.arpa ([#16](https://github.com/ayeshLK/vehicle-logbook/issues/16))

### Features

* serve the deployment over TLS only, with the name logbook.home.arpa ([#16](https://github.com/ayeshLK/vehicle-logbook/issues/16)) ([7125612](https://github.com/ayeshLK/vehicle-logbook/commit/712561203fd3b5c4754e13ffde86602c93e5c8ff))


### Documentation

* add status badges to the README ([#20](https://github.com/ayeshLK/vehicle-logbook/issues/20)) ([161cd45](https://github.com/ayeshLK/vehicle-logbook/commit/161cd45cf88536e2d95e7c9ea683edb7502b9ac9))
* explain starting the logbook automatically after a restart ([#21](https://github.com/ayeshLK/vehicle-logbook/issues/21)) ([f70905a](https://github.com/ayeshLK/vehicle-logbook/commit/f70905a0f844ac12442b85e6eba91a2f3266c812))
* make Docker the quick start and publish the compose file with each release ([#19](https://github.com/ayeshLK/vehicle-logbook/issues/19)) ([d69fcc7](https://github.com/ayeshLK/vehicle-logbook/commit/d69fcc7f8f8e83d706498c4af381be67e9be92e6))

## [0.2.0](https://github.com/ayeshLK/vehicle-logbook/compare/vehicle-logbook-v0.1.0...vehicle-logbook-v0.2.0) (2026-12-09)


### Features

* ship a ready-to-run compose file that pulls the release image ([#11](https://github.com/ayeshLK/vehicle-logbook/issues/11)) ([fa7d070](https://github.com/ayeshLK/vehicle-logbook/commit/fa7d0705fde8e364778db738d27e3bcb9caaea79))


### Documentation

* say the published image is available and what was tested ([#9](https://github.com/ayeshLK/vehicle-logbook/issues/9)) ([2c09b5a](https://github.com/ayeshLK/vehicle-logbook/commit/2c09b5af3cc561f17be32d73e9f8a2121cb3b73a))

## 0.1.0 (2026-12-10)

The first release of the Vehicle Logbook: a self-hosted logbook for an electric vehicle. It runs on your own computer, keeps its data
in a folder or Docker volume you control, and needs no account or cloud.

### Features

* **Charges and weekly checks.** Log a charge from the charger's figure and the battery percentage before and after (it works for cars
  that show only a percentage and never the energy that reached the battery), plus a quick odometer check with optional 12V and pack voltages.
* **Service history.** What the garage did, the next-due odometer or date for each job, readings (voltages, tyre depths, alignment) and documents.
* **What's due.** Overdue, due soon and upcoming items, with an estimate of when each falls due.
* **Trends and insights.** Charts with limits, projections and comparison, and efficiency, charging power, cell-voltage spread and costs by month.
* **An AI agent can help.** Connect an agent over MCP with three access levels and an audit of everything it changed; it uses the same checks as the screens.
* **Your data stays yours.** Full export in a plain documented format, spreadsheets, verified automatic backups, restore and an integrity check.
* **Optional password sign-in,** with limits on wrong guesses (each one logged) and a "Sign out everywhere" button in Settings.
* **Docker.** `docker compose up` starts the logbook with Caddy providing HTTPS; data and backups live in volumes. Images for Intel/AMD
  and ARM are published to `ghcr.io/ayeshlk/vehicle-logbook` with each release. See [Running with Docker](docs/docker.md).

### Bug fixes

* A data or backups folder the program cannot write to now stops at startup with a message naming the folder, the user and the fix,
  instead of a stack trace ([#4](https://github.com/ayeshLK/vehicle-logbook/issues/4)).

### Notes

* **Requires Node 26** (the current LTS line) to run without Docker; the Docker image already includes it.
* **Not yet tested:** Windows, and a real Raspberry Pi or other ARM Linux machine. The certificate steps for each device are the standard
  ones, not run on every system. See the "What has been tested" table in the Docker guide.
