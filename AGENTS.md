# Instructions for coding agents

A self-hosted, single-owner logbook for an electric vehicle: charges, weekly checks, garage visits, what is due, battery health. Node 26,
strict TypeScript, Hono + SQLite (Kysely), React 19 + Vite, an MCP endpoint for agents. It ships as Docker images with Caddy providing TLS.
The README says what it is and how to run it; this file holds what you cannot easily read from the code.

## Commands

```
npm test                  # the whole suite (vitest)
npm run typecheck         # server and the tests (also compiles web modules the tests import)
npm run typecheck:web     # the screens
npm run build && npm run build:web
npm run license:check     # every source file needs the Apache-2.0 header; `npm run license:headers` adds it
openspec validate <change> --strict
npm run demo              # app on sample data in ./demo-data, to look at a change in a browser
```

CI runs all of these plus a real Docker stack check (`scripts/check-stack.sh`). Run the checks before you say something works, and say
plainly what you did not run.

## Layout and rules that are enforced

- `src/core` is the application: use cases, checks, analytics. `src/data` is the only code that touches the database. `src/adapters/web`
  and `src/adapters/mcp` are the two entrances and may not import each other. `tests/architecture.test.ts` fails if you break this.
- Both entrances must behave the same: put a rule in `core`, not in a route or a screen.
- Data rules are in `docs/data-conventions.md`. The ones that bite: the schema changes only through a **new** migration (never edit a released
  one); unknown is `NULL`, never `0`; tables are `STRICT` with constraints in the migration.
- A write that has several steps is one transaction (the Kysely `db.transaction().execute`); a thrown error must roll back everything.
- Optional values are cleared with `null`. A number box holding text must reach the server as text so it is refused; `NaN` would become
  JSON `null`, which means "clear".

## The screens (`web/`)

- Pure logic (turning a form into a request) lives in React-free modules such as `serviceEdit.ts` and `chargeEdit.ts` so it is tested without a
  browser. The root `tsconfig` compiles those modules for the tests too, so **relative imports in them need a `.js` extension**.
- Do not give two files names that differ only in case (`ServiceEdit.tsx` and `serviceEdit.ts`): it breaks case-insensitive file systems.
- A saved record is edited with a `PATCH` that carries **only what changed**, answering 200 stored, 409 needs confirmation (repeat with
  `?confirm=true`), 422 with field messages, 404. Follow that shape for new edits. A message about a value belongs beside that value.
- Check a change in a real browser (use `npm run demo`), at a narrow width and in the light theme, not only with tests.

## Working in this repository

- Non-trivial changes go through OpenSpec (`openspec/`): a proposal, a spec delta, a design and tasks, then implementation, then archive,
  which merges the delta into `openspec/specs/`. Read the relevant spec before changing behaviour.
- Work on a branch and open a pull request; do not commit to `main`. The owner reviews and merges. Pull request titles must follow
  Conventional Commits because release-please reads them (`docs/releasing.md`): `feat:` and `fix:` start a release, `docs:`, `chore:`, `ci:`,
  `build:`, `test:` and `refactor:` do not. Every push to `main` regenerates the open release PR, so write release notes only after the
  last merge.
- Keep one focus per change. Note what you noticed along the way instead of widening the change.

## Deployment facts that are easy to get wrong

- Only Caddy's TLS port is published (default 8443). The app is on an internal-only network and there is no plain-HTTP address. Do not add a
  published port or a way around TLS.
- `docker-compose.yml` (release image, version pinned by release-please via the `x-release-please-version` marker) and
  `docker-compose-dev.yml` (builds from source) differ only in the logbook's `image`/`build` lines; CI checks it. Change them together.
- Users' records live in Docker volumes and survive upgrades; never suggest `docker compose down -v`. The database migrates itself on start.

## Safety

- Treat the owner's data as precious: never run destructive commands against a real data directory, use a throwaway `DATA_DIR`.
- Never put tokens, passwords or the owner's details in code, logs, docs or commit messages.
