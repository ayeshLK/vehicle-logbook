# Stack decision

Decided for change `ev-logbook-first-slice` (task 1.1). Any item can be revised later; the data-access layer and the application layer are designed so that none of these choices spreads beyond its own module.

## Choices

| Concern | Choice | Why |
| --- | --- | --- |
| Language | TypeScript (strict), Node 22 LTS | One language across the web UI, server and MCP interface; the most mature MCP SDK |
| Application layer | Plain TypeScript modules, no framework | Core rules stay independent of the web and MCP adapters (design: adapters share one application layer) |
| Database | SQLite (WAL, busy timeout, foreign keys on, STRICT tables) via `better-sqlite3` | Single owner, tiny volume, one file to back up (design decisions 1 and 2) |
| Data access | Kysely (typed query builder) behind async repository functions | Same queries run on SQLite and Postgres dialects; migrations built in |
| Migrations | Kysely `Migrator` with versioned TypeScript migration files | Versioned migrations from the first table (design decision 2) |
| Validation | Zod | One schema per input, shared by web and MCP, so both apply identical rules |
| HTTP (web adapter) | Hono | Small, typed, runs on Node; serves the web UI's JSON endpoints and static assets |
| Web UI | React + Vite, built as a mobile-friendly PWA | Matches the mobile-first requirement |
| Charts | uPlot | Small and fast for time series; handles gaps, limit lines and overlays |
| MCP | Official `@modelcontextprotocol/sdk` | The agent interface (spec: agent-interface) |
| Tests | Vitest | Fast, TypeScript-native, same runner for core, data and adapters |

## Keeping the database choice from becoming permanent

TypeScript does not bind the project to SQLite; the way the database is used could. Guards:

- All data access goes through async repository functions, even though `better-sqlite3` is synchronous. No SQLite driver type appears outside `src/data`.
- Kysely with a dialect setting, not an ORM whose schema is written per database.
- Portable columns: UTC ISO-8601 text for timestamps, integers in minor units for money and energy, UUID text for ids, no dependence on JSON functions in core queries.
- SQLite-only DDL (`STRICT`) is isolated in one marked place in the migrations.
- The tested export and import (spec: data-portability) is the database-independent route for moving data.
- Optional later: run the repository test suite against Postgres in CI to catch drift.

## Deferred

A documented REST/OpenAPI API is not part of this slice. The web adapter exposes the HTTP endpoints the UI needs; a public, documented API is added when something other than the UI needs it.
