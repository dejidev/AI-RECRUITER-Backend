# Progress

Where the rebuild stands. Update this file in the same commit as the work it describes. The milestones and their "done when" tests are in [TECHNICAL_PLAN.md](TECHNICAL_PLAN.md#milestones).

## Current: milestone 3, `/v1` routing, error format and logging

Branch: `milestone-3-v1-errors-logging`, from `master`.

**Done when:** tests cover the new error shape and status codes.

Decisions for this milestone:

- The prototype stays at `/interface` until milestone 4 deletes it. `/v1` starts empty; new features mount there from milestone 8.
- The new error format applies to every route, prototype included, so there is one error handler. The prototype's success responses keep their old shape until they are deleted.
- Every response carries an `X-Request-Id` header. Error bodies repeat it as `requestId`, so a user can quote it when reporting a problem.

| Task | Status | Notes |
| --- | --- | --- |
| 1. `/v1` router | Done | `routes/index.ts` holds `v1Router`, mounted at `/v1` in `app.ts`. Empty for now, so every `/v1` path answers 404. The prototype router is renamed `prototype`, with a note not to add to it. |
| 2. Logger: `pino`, `LOG_LEVEL` and `LOG_FORMAT` settings, no more `console` calls in the server | Done | `lib/logger.ts`. JSON lines by default (for hosting), readable coloured lines with `LOG_FORMAT=pretty` (local). Passwords, tokens and auth headers are redacted. `.env.test` sets `LOG_LEVEL=silent`. The one `console` call left is in `env.ts`, which reports bad settings before the logger can exist. Installed `pino`, `pino-http` (used in task 3) and `pino-pretty` (dev only): about 2 MB, 0 vulnerabilities. |
| 3. Request logging and request IDs | Done | `middleware/request-logger.ts` (`pino-http`), first in `app.ts`. One line per request: method, path, status, time; 4xx at `warn`, 5xx at `error` with the stack. Every response gets an `X-Request-Id`; a client's own id is reused only if it is short and plain. Bodies, headers and query strings are never logged, and `/health` isn't logged at all. Checked by hand: ids, levels, the crash stack, and no secrets in the output. |
| 4. New error format: error codes, one error handler, rate limits through it | Done | Errors are `{ error: { code, message, details, requestId } }`. `lib/http.ts` lists the stable codes; `HttpError` picks one from the status when the thrower doesn't name one, so the prototype's `throw` lines are unchanged. The handler maps validation errors (`VALIDATION_FAILED`, with each field in `details`), malformed JSON (`INVALID_JSON`), oversized bodies (`PAYLOAD_TOO_LARGE`), upload errors (`FILE_TOO_LARGE`, `INVALID_UPLOAD`) and everything unexpected (`INTERNAL_ERROR`, details never sent). Rate limits go through the same handler (`RATE_LIMITED`). One test assertion changed to read the new shape. |
| 5. Tests for the error shape and status codes | Done | New `test/errors.test.ts` (10 tests, under a second, no database): the shape, the request id, and every code from `NOT_FOUND` to `INTERNAL_ERROR` and `RATE_LIMITED`. `test/api.test.ts` now checks the code next to each status, such as `[410, "GONE"]`. `npm test` runs every `test/**/*.test.ts` file: 16 tests pass. Checked that the tests catch real mistakes by breaking the handler on purpose twice (no `requestId`; leaking the real error): both were caught. |
| 6. Docs: plan conventions, README, env examples | Done | The plan's API conventions describe `requestId` and where the codes live, and its security section covers what logs may contain. The README has a new "API basics" section (`/v1`, `X-Request-Id`, the error shape with an example), the logging settings and the updated structure. The env examples were updated in task 2. |

All tasks are done. The "done when" test holds: `test/errors.test.ts` covers the error shape and every status code the API uses, and `test/api.test.ts` checks the code next to each status. 16 tests pass.

**Next:** push this branch and merge it into `master`. Then milestone 4: a fresh database schema, removing the prototype API and its tables, UUIDv7 ids and cursor pagination helpers.

## Notes for later

- **Old commits overwrite `.env.test`.** Before commit `bea43c7`, `.env.test` was tracked with throwaway values. Checking out an older commit (or an old branch) replaces your local `.env.test` without warning, and coming back deletes it, because git treats ignored files as safe to overwrite. This happened once while merging milestones 1 and 2. Recreate it with the `neon cs` commands in `.env.test.example`.

- **Remove the `overrides`** in `package.json` when Prisma is upgraded to a version that no longer pins the vulnerable `effect` and `mysql2` versions. Prisma 8 is a separate decision: on 23 December 2026 its newest build on npm's `latest` tag was still a release candidate.
- **App database time limits:** the app's `pg` driver waits forever for a connection by default. Add a connection and query time limit with Sentry in milestone 7, so a stuck database gives a clear error instead of hanging requests. (Kept out of milestone 3 to keep it small.)
- **`sslmode` warning:** the `pg` driver warns that `sslmode=require` will mean weaker certificate checks in its next major version. Before upgrading to `pg` 9, change the URLs to `sslmode=verify-full`.
- **npm install scripts:** npm warns that `prisma`, `@prisma/engines` and `esbuild` have install scripts not yet covered by `allowScripts`. Everything works locally because they were installed earlier. Check it on the first clean `npm ci` in CI (milestone 5).

## Completed milestones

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
