# Progress

Where the rebuild stands. Update this file in the same commit as the work it describes. The milestones and their "done when" tests are in [TECHNICAL_PLAN.md](TECHNICAL_PLAN.md#milestones).

## Current: milestone 5, API documentation and CI

Branch: `milestone-5-docs-ci`, from `master`.

**Done when:** `/v1/docs` loads and CI passes on a pull request.

Decisions for this milestone:

- **The OpenAPI document is built from the same Zod schemas that check requests**, with `zod-openapi` (0.04 MB). Each feature's routes file will describe its paths next to its router, so a route and its docs change together.
- **The docs page is Swagger UI, served by our own server** (`swagger-ui-express`; about 3.5 MB to install, once). Loading it from a public CDN instead would download about 1.5 MB on most visits and need a looser Content Security Policy. Its install-time analytics (Scarf) are turned off.
- **CI runs tests on a short-lived Neon branch**, as the plan says: made from `dev`, with a new empty database, deleted at the end of the run and set to expire after 2 hours in case deletion fails. It uses an API key that can only reach this project. CI runs on GitHub's computers, so it uses none of your internet data.

| Task | Status | Notes |
| --- | --- | --- |
| 1. OpenAPI document from the Zod schemas: the shared error format and `/health` | Done | `routes/docs.routes.ts` builds the document (OpenAPI 3.1) once at startup; each feature will add the paths its routes file exports. `lib/openapi.ts` has the shared pieces: the `X-Request-Id` header, `jsonResponse()`, and the common error responses. The `Error` schema lives in `schemas/common.schema.ts`; it lists the codes from `lib/http.ts`, now an array the docs can read. `HttpError` details must now be a list of `{ field, message }`, as the format always promised. The id and `?limit=`/`?cursor=` schemas describe themselves. Every error test now also checks the response against the `Error` schema, which is strict, so an undocumented field fails; the health test checks its body and header against the docs. Breaking the format on purpose twice failed 7 tests each time. New `test/openapi.test.ts`. 24 tests pass; `npm audit` finds nothing. |
| 2. Serve `/v1/openapi.json` and the docs page at `/v1/docs` | Done | `docsRouter` in `routes/docs.routes.ts`, mounted in `routes/index.ts`. The page is Swagger UI from `node_modules`: 3 KB of HTML plus about 2.2 MB of its own scripts and styles, loaded from our server, not a CDN. Helmet's strict policy stays: no inline scripts, nothing from other sites (the one `new Function` in Swagger UI is a fallback modern browsers never reach). `/v1/docs` redirects to `/v1/docs/` with a fixed target. Only the 7 files the page uses are served; Swagger UI's demo page, OAuth helper and `package.json` answer 404. The page always reads our document (a `?url=` can't swap it) and never sends it to swagger.io's validator. Checked from the built `dist/` too. Breaking it on purpose twice failed a test each time. 27 tests pass; `npm audit` finds nothing. |
| 3. Bring back the "test database names end in `_test`" check (lost with the prototype tests), and let `npm test` run without a `.env.test` file, for CI | Done | The check was in `test/api.test.ts`, deleted in milestone 4; the tests since then only read, so nothing was at risk. Now `test/check-test-database.ts` runs first in `npm test`, before migrations too (the old check ran after them). It checks `DATABASE_URL` and `DATABASE_URL_UNPOOLED`, and prints only database names, never URLs. `npm test` reads `.env.test` only if it exists (`--env-file-if-exists`), and settings already in the environment win over the file, so CI can pass its own. New `test/check-test-database.test.ts` (fake URLs, no database). 31 tests pass. |
| 4. GitHub Actions: type check, build, `npm audit`, and the tests on a short-lived Neon branch | Done | `.github/workflows/ci.yml`, on every pull request and every push to `master`. One job: `npm ci`, type check, build, `npm audit --audit-level=high`, then a Neon branch `ci-<run id>` from `dev` with a new empty `ai_recruiter_ci_test` database, `npm test` on it (migrations from scratch, then every test), and the branch deleted even if a step fails; it also expires after 2 hours. The Neon API key reaches only the two Neon steps, not `npm ci`, and the database URLs are masked in the logs. Rehearsed locally with the same commands and my Neon login: both migrations applied to the empty database, 31 tests passed in 56 seconds, and the branch was deleted (only `dev` and `production` remain). |
| 5. CI access: a Neon API key for this project only, saved in GitHub as a secret | Done | Key `github-actions-ci` (Neon id 3686790), made with `neon api-keys create --project-id`: it can't reach other projects or make keys, but can change anything inside this project. Checked that it works the way CI uses it (no `.neon` file, empty CLI config). Saved in GitHub as the `NEON_API_KEY` secret, with `NEON_PROJECT_ID` as a variable. The first attempt landed outside the Actions repository settings, so CI saw neither; the Neon step now says which setting is missing. The local copy of the key was deleted once CI used it. |
| 6. Open a pull request and see CI pass | Done | Pull request #1. Run 1 failed at the type check: the Prisma client is generated code, kept out of git, and only `npm run build` generated it, so `npm run typecheck` failed on any fresh install (locally the client was left over); `typecheck` now generates it first. Runs 2 to 4 failed at the Neon step because CI couldn't see the key or the project id; job logs are only visible to signed-in admins, so the step now writes a readable note naming what's missing, and any Neon CLI error. Run 5 passed. Node's test runner also passes when no test file matches, so the test step now fails on 0 tests and notes the count: run 6 passed with "31 of 31 tests passed", about 30 seconds of steps (the tests take 5, close to Neon's servers). Neon kept only `dev` and `production`. CI's clean `npm ci` worked despite npm's install-scripts warnings. |
| 7. Docs: plan, README | Done | Done before tasks 5 and 6, so the pull request holds the whole milestone. README: CI badge, docs link, the test-database check, CI, structure and contributing rules. Plan: routes files describe their own docs, how the docs are served and checked, the CI steps, and decision rows for the docs page and the CI database. |

All tasks are done. The "done when" test holds: `/v1/docs/` loads with every file it uses (checked over HTTP from the source and from the built `dist/`), and CI passed on pull request #1, with all 31 tests on a fresh Neon database.

**Next:** merge pull request #1 into `master`. Then milestone 6: file storage, with the R2 module, the Document table, signed download links, and a fake storage for tests.

## Notes for later

- **Protect the `production` Neon branch before launch.** CI's API key can change or delete anything in the project, `production` included. Protected branches need a paid Neon plan; the other option is a separate Neon project for CI.
- **Old commits overwrite `.env.test`.** Before commit `bea43c7`, `.env.test` was tracked with throwaway values. Checking out an older commit (or an old branch) replaces your local `.env.test` without warning, and coming back deletes it, because git treats ignored files as safe to overwrite. This happened once while merging milestones 1 and 2. Recreate it with the `neon cs` commands in `.env.test.example`.

- **Remove the `overrides`** in `package.json` when Prisma is upgraded to a version that no longer pins the vulnerable `effect` and `mysql2` versions. Prisma 8 is a separate decision: on 23 December 2026 its newest build on npm's `latest` tag was still a release candidate.
- **App database time limits:** the app's `pg` driver waits forever for a connection by default. Add a connection and query time limit with Sentry in milestone 7, so a stuck database gives a clear error instead of hanging requests. (Kept out of milestone 3 to keep it small.)
- **`sslmode` warning:** the `pg` driver warns that `sslmode=require` will mean weaker certificate checks in its next major version. Before upgrading to `pg` 9, change the URLs to `sslmode=verify-full`.

## Completed milestones

### Milestone 4, fresh schema

Merged into `master` on 27 December 2026. The "done when" test held: a clean database ran both migrations and `/health` returned `200 {"status":"ok"}` against it. 21 tests passed.

| Task | Status | Notes |
| --- | --- | --- |
| 1. Tests for CV parsing | Done | `test/resume.test.ts` calls the parser directly, so its coverage outlived the prototype tests. |
| 2. Remove the prototype API | Done | `/interface`, its routes, controllers, schemas, sign-in check, `ok()` wrapper and tests are gone. `/health` returns `{ "status": "ok" }`. |
| 3. Remove the prototype tables | Done | Migration `20261227141545_drop_prototype_tables`, applied to the test and `dev` databases (0 rows checked first). Production untouched. |
| 4. Clean-database check | Done | Both migrations ran on a new empty database and `/health` passed; `test/health.test.ts` repeats the health check every run. |
| 5. UUIDv7 ids | Done | Made by the database (`uuidv7()`, Postgres 18); the template is in `schema.prisma`. `schemas/common.schema.ts` refuses ids that aren't UUIDv7s. |
| 6. Cursor pagination helpers | Done | `lib/pagination.ts`: `?limit=` and `?cursor=` in, `{ data, nextCursor }` out; works when the cursor row was deleted. |
| 7. Docs | Done | Plan and README describe ids, paging and the removal of the prototype. |

### Milestone 3, `/v1` routing, error format and logging

Merged into `master` on 27 December 2026. The "done when" test held: `test/errors.test.ts` covered the error shape and every status code, and 16 tests passed.

| Task | Status | Notes |
| --- | --- | --- |
| 1. `/v1` router | Done | `routes/index.ts` holds `v1Router`, mounted at `/v1`. Empty until milestone 8. |
| 2. Logger | Done | `lib/logger.ts` (`pino`): JSON lines by default, readable lines with `LOG_FORMAT=pretty`. Passwords, tokens and auth headers are redacted. Tests use `LOG_LEVEL=silent`. `env.ts` keeps one `console` call, because it runs before the logger can exist. |
| 3. Request logging and request IDs | Done | `middleware/request-logger.ts` (`pino-http`): one line per request, 4xx at `warn`, 5xx at `error` with the stack. Every response has an `X-Request-Id`. Bodies, headers and query strings are never logged; `/health` isn't logged. |
| 4. New error format | Done | `{ error: { code, message, details, requestId } }`. Codes are listed in `lib/http.ts`; `HttpError` picks one from the status when none is named. Validation, malformed JSON, oversized bodies, upload errors, rate limits and crashes all go through one handler. |
| 5. Tests for the error shape and status codes | Done | `test/errors.test.ts` (no database). `npm test` runs every `test/**/*.test.ts` file. Breaking the handler on purpose twice made the tests fail both times. |
| 6. Docs | Done | README "API basics" section; plan conventions and security notes. |

### Milestone 2, MVC folder structure

Merged into `master` on 27 December 2026 (fast-forward, together with milestone 1). The "done when" test held: `test/` was unchanged and all 6 tests passed.

| Task | Status | Notes |
| --- | --- | --- |
| 1–3, 6. First layout: one folder per feature (`src/modules/`) | Replaced | On 26 December 2026 the structure changed to MVC: one folder per layer. Tasks 8 to 11 replaced these. |
| 4. Build housekeeping | Done | `build` empties `dist/` first, so files from moved or deleted code no longer linger. `@neon/config` and `@neon/env` moved to `devDependencies` (only the Neon CLI uses them). `neon.ts` is type-checked. |
| 5. Run tests on Neon instead of Docker | Done | Docker Desktop was using too much internet data. Tests use a separate `ai_recruiter_test` database on the Neon `dev` branch, so the test file's "database name must end in `_test`" guard still applies. `.env.test` holds a password, so it is gitignored; `.env.test.example` explains how to fill it in. `docker-compose.yml` and the `db:up`/`db:down` scripts are gone. A test run takes about 85 seconds, against about 15 locally. |
| 7. Switch the plan to MVC | Done | "Code structure" in the technical plan describes the MVC folders, the rules for each layer and how MVC maps to an API. |
| 8–10. Auth, jobs, applications into MVC folders | Done | Each feature has `routes/<name>.routes.ts`, `controllers/<name>.controller.ts` and `schemas/<name>.schema.ts`. The prototype's handlers moved into controllers unchanged, so they still query the database directly until milestone 4 deletes them. CV parsing became `services/resume.service.ts`; upload limits are in `middleware/upload.ts`; password hashing is in `lib/password.ts`. Handlers that read `:id` are typed `RequestHandler<{ id: string }>`, because Express only infers that type when the handler is written inside the route. |
| 11. README structure section for MVC | Done | |
| 12. Give Prisma commands 60 seconds to connect | Done | On a slow internet connection, connecting to Neon took 10 to 39 seconds, and Prisma's command-line tool gives up after 5 (error P1001). `prisma.config.ts` adds `connect_timeout=60` unless the URL sets its own; done in code because `neon checkout` rewrites `.env`. |

### Milestone 1, development setup

Merged into `master` on 27 December 2026.

| Task | Status | Notes |
| --- | --- | --- |
| 1. Neon `dev` branch for development | Done | Created from `production` with `neon checkout dev --create`. `neon.ts` exempts `dev` from the 7-day expiry that other new branches get. Local `.env` points at `dev`. |
| 2. Fix the npm audit warnings | Done | All 4 came from the `prisma` CLI pinning `effect` 3.20.0 and `mysql2` 3.24.4. npm `overrides` move them to the first fixed versions (3.22.1 and 3.25.0) without upgrading Prisma. |
| 3. Stop tests from migrating the wrong database | Done | `prisma.config.ts` filled `DATABASE_URL_UNPOOLED` in from `.env`, so `npm test` applied migrations to the `dev` branch instead of the test database (nothing was pending, so nothing changed). It now skips `.env` when the command already sets `DATABASE_URL`. |
| 4. Add this progress file and update the README for the `dev` branch | Done | |
