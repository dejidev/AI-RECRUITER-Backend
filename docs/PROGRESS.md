# Progress

Where the rebuild stands. Update this file in the same commit as the work it describes. The milestones and their "done when" tests are in [TECHNICAL_PLAN.md](TECHNICAL_PLAN.md#milestones).

## Current: milestone 7, job queue and worker

Branch: `milestone-7-job-queue`, from `master`.

**Done when:** a test job runs in the worker, and the app runs with or without Sentry.

Decisions for this milestone:

- **pg-boss**, as planned: the queue lives in the Postgres we already have, in its own `pgboss` schema, which pg-boss creates and upgrades itself, so it stays out of Prisma's migrations. About 8 MB to install.
- **The worker is a second process from the same code** (`src/worker.ts`). It connects with the direct database URL, because the queue needs features Neon's connection pooler doesn't support. The API only sends jobs.
- **Sentry through the official `@sentry/node`** (chosen 28 December 2026; about 60 MB unpacked). Off unless `SENTRY_DSN` is set, so no Sentry account is needed yet. Errors only, with no performance tracing unless turned on (Sentry's free plan has small quotas). No request headers, bodies, cookies or IP addresses are sent, matching the rules for logs.

| Task | Status | Notes |
| --- | --- | --- |
| 1. Database time limits for the API: stop waiting for a connection after a set time, and stop queries that run too long | Done | `lib/db.ts`: 60 seconds to connect and 30 for each query (`DB_TIME_LIMITS`), so a database outage gives an error instead of requests that hang. Both are generous because on a slow internet connection connecting took 20 to 45 seconds; next to Neon it takes well under a second. The app keeps the query limit itself: Neon's connection pooler silently ignores `statement_timeout` sent when connecting, and refuses it in `options` (both tried on 28 December 2026). A connection whose query timed out is closed, not reused (checked in `pg-pool`). New `test/db-limits.test.ts`: a slow query fails at the limit and the next one works; connecting to an address with nothing on it fails at the limit. Checked by CI: locally, tests kept failing on connecting, from a very slow internet connection that day. |
| 2. Sentry: report unexpected API errors and crashes; off without `SENTRY_DSN` | Done | `@sentry/node` 11.29 (about 4 minutes to install on a slow connection; 0 vulnerabilities). `lib/sentry.ts` and `src/instrument.ts`, loaded first with `node --import` by `npm start` and `npm run dev` (`server.ts` also starts it, in case). The error handler reports 5xx errors with the request id; 4xx answers aren't reported. Sentry's own Express capture is off: it guesses the status from the error, so it would report validation errors as crashes. **Privacy:** Sentry 11 collects headers, cookies, bodies, query strings, user details, local variables, database values, job data and AI prompts by default; all are off (`DATA_COLLECTION`), and `scrubEvent` strips whatever request or user data remains. Settings: `SENTRY_DSN`, `SENTRY_ENVIRONMENT`, `SENTRY_TRACES_SAMPLE_RATE` (0 by default). New `test/sentry.test.ts` starts the real server against a fake Sentry server: with a DSN, a 500 arrives with its request id and none of the email, cookie or query values sent with it, and a 404 isn't reported; without one, the app answers as usual. Turning Sentry's Express capture back on, or removing both privacy layers, each failed a test. 62 tests pass. |
| 3. Queue module: pg-boss on the direct URL, one list of job names and their data, sending jobs from services | Done | pg-boss 12.43 (9 packages, 0 vulnerabilities; shares one `pg` with Prisma). `queue/jobs.ts` lists every job and its data type (`JobData`) and retry settings (`QUEUES`); the first is `system.ping`, a test job. `lib/queue.ts`: `createBoss()` on `DATABASE_URL_UNPOOLED` (new optional setting; falls back to `DATABASE_URL`), in the `pgboss` schema, with the same 60-second connect limit; upkeep and schedules only in the worker. `sendJob(name, data)` is typed by `JobData`, and starts the API's queue connection on first use. `prepareQueues()` creates missing queues and puts back the settings from `QUEUES`, since pg-boss only applies them when a queue is first created. Queue errors (such as a dropped connection) are logged and sent to Sentry instead of crashing the process. New `test/queue.test.ts`: a sent job is stored with its data and settings; changed settings are put back. Skipping the update failed a test. 64 tests pass. |
| 4. Worker process: runs the job handlers, retries, reports final failures to Sentry, stops cleanly | Done | The "done when" test passes. `src/worker.ts` (`npm run worker`, `npm run dev:worker`): starts the queue (5 tries, for a slow or briefly unreachable database), puts back the queue settings, and runs every handler in `queue/handlers.ts`. `queue/run-job.ts` logs each attempt; a failure goes back to the queue to be retried, and only the last attempt's failure goes to Sentry, tagged with the job's name and id. On SIGINT or SIGTERM it lets running jobs finish (up to 30 seconds), then exits. New `test/worker.test.ts` starts the real worker as its own process: a test job runs and its answer is saved; a failing job is retried once, then fails, with exactly one Sentry report; and it stops cleanly when asked (Linux only, so checked in CI: Windows can't send SIGTERM). Reporting every failed attempt, or swallowing a failure, each failed a test. The fake Sentry server moved to `test/fake-sentry.ts`, shared with the Sentry test. 66 tests pass locally, 1 skipped. |
| 5. Docs: plan, README, settings examples | Done | README: phase 1 done, milestone 8 next; what's built; job queue and error alerts in the stack; `npm run worker` and `npm run dev:worker`; `worker.ts`, `instrument.ts` and `queue/` in the folder list. Plan: Sentry and its privacy settings, how background jobs work (job list, retries, final failures to Sentry, stopping), database time limits, the worker's settings in production, and decision rows for Sentry and merging without pull requests. `.env.example` has the Sentry settings (task 2) and says the queue uses `DATABASE_URL_UNPOOLED` (task 3). |

All tasks are done. The "done when" test holds: a test job runs in the worker (`test/worker.test.ts`), and the app runs with or without Sentry (`test/sentry.test.ts`). CI passed on the branch with all 67 tests, including the clean stop, which only runs on Linux.

**Next:** merge into `master`, then milestone 8: sign-up, sign-in, access and refresh tokens, sign-out, `GET`/`PATCH /me`.

## Notes for later

- **Production file storage before launch:** create the `documents` bucket on the `production` branch, pull its keys into the host's settings, and run `npm run check:storage` there. Check Neon Object Storage's free allowance and prices first (neon.com was unreachable when it was chosen).
- **Protect the `production` Neon branch before launch.** CI's API key can change or delete anything in the project, `production` included. Protected branches need a paid Neon plan; the other option is a separate Neon project for CI.
- **Old commits overwrite `.env.test`.** Before commit `bea43c7`, `.env.test` was tracked with throwaway values. Checking out an older commit (or an old branch) replaces your local `.env.test` without warning, and coming back deletes it, because git treats ignored files as safe to overwrite. This happened once while merging milestones 1 and 2. Recreate it with the `neon cs` commands in `.env.test.example`.
- **Remove the `overrides`** in `package.json` when Prisma is upgraded to a version that no longer pins the vulnerable `effect` and `mysql2` versions. Prisma 8 is a separate decision: on 23 December 2026 its newest build on npm's `latest` tag was still a release candidate.
- **`sslmode` warning:** the `pg` driver warns that `sslmode=require` will mean weaker certificate checks in its next major version. Before upgrading to `pg` 9, change the URLs to `sslmode=verify-full`.

## Completed milestones

### Milestone 6, file storage

Merged into `master` on 27 December 2026, without a pull request (your choice); CI then passed on `master` with all 56 tests on a fresh Neon database. The "done when" test held: upload, hash reuse and download are tested (`test/documents.service.test.ts`).

| Task | Status | Notes |
| --- | --- | --- |
| 1. One file-type check by content | Done | `lib/file-types.ts`, shared by the CV parser and uploads. A DOCX must really be a Word file, and a DOC must hold Word's `WordDocument` stream. |
| 2. Storage module | Done | `lib/storage.ts`, signed with `aws4fetch`: uploads carry their SHA-256 in the signature, download links last 5 minutes and always download, failed connections and busy replies are retried. In-memory storage for tests. |
| 3. Document table | Done | Migration `add_documents`, with database checks on the hash and size. The pagination helpers are checked against it. |
| 4. Documents service | Done | `services/documents.service.ts`: size and type checks, one copy per owner per file (two uploads at once included), download links, delete. |
| 5. Storage account | Done | Neon Object Storage: a private `documents` bucket on `dev`. `npm run check:storage` passes against it. |
| 6. Docs | Done | Plan and README name Neon Object Storage, with Cloudflare R2 as the fallback. |

### Milestone 5, API documentation and CI

Merged into `master` on 27 December 2026 (pull request #1). The "done when" test held: `/v1/docs/` loads, and CI passed on the pull request with all 31 tests on a fresh Neon database.

| Task | Status | Notes |
| --- | --- | --- |
| 1. OpenAPI document from the Zod schemas | Done | `routes/docs.routes.ts` builds it with `zod-openapi`; shared pieces in `lib/openapi.ts`. Error and health tests check real responses against the documented schemas. |
| 2. Serve `/v1/openapi.json` and `/v1/docs/` | Done | Swagger UI from `node_modules`, under helmet's strict policy; only the 7 files the page uses are served. |
| 3. Test-database check, and `npm test` without `.env.test` | Done | `test/check-test-database.ts` runs first; settings from the environment win over the file. |
| 4. GitHub Actions | Done | Type check, build, audit, then migrations and tests on a temporary Neon branch of `dev`, deleted after each run. Fails if 0 tests ran. |
| 5. CI access | Done | A Neon API key limited to this project, as the `NEON_API_KEY` secret, with the `NEON_PROJECT_ID` variable. |
| 6. Pull request and CI | Done | Runs 1 to 4 failed (Prisma client not generated before the type check; settings outside the Actions repository settings), each fixed. |
| 7. Docs | Done | README and plan describe the docs, the test-database check and CI. |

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
