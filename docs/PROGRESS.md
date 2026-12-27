# Progress

Where the rebuild stands. Update this file in the same commit as the work it describes. The milestones and their "done when" tests are in [TECHNICAL_PLAN.md](TECHNICAL_PLAN.md#milestones).

## Current: milestone 4, fresh schema

Branch: `milestone-4-fresh-schema`, from `master`.

**Done when:** migrations run on a clean database and the health check passes.

Decisions for this milestone:

- **Add a migration that drops the prototype tables; don't wipe the migration history.** Every existing database (dev, test, and production at launch) updates normally, and a clean database runs both migrations and ends up with the same result. The prototype tables on `dev` were checked first: 0 rows.
- **The database creates the ids.** Neon runs Postgres 18, which has `uuidv7()` built in, so new tables use `@default(dbgenerated("uuidv7()")) @db.Uuid`. Rows inserted by scripts or the queue get ids too, not only those created through Prisma.
- **Tables arrive with their features.** After this milestone the schema has no tables. Each feature adds its own: the Document table in milestone 6, User and Session in milestone 8, and so on. Checked first: Prisma still generates a working client with no tables.
- **Kept from the prototype for later milestones:** CV parsing (`services/resume.service.ts`, milestone 6), upload limits (`middleware/upload.ts`, milestone 6), password hashing (`lib/password.ts`, milestone 8), the rate limiter, and the `jsonwebtoken` package and `JWT_SECRET` setting (milestone 8).

| Task | Status | Notes |
| --- | --- | --- |
| 1. Tests for CV parsing, so its coverage survives the prototype tests being deleted | Done | `test/resume.test.ts` calls the parser directly: name, email and phone from a PDF; the fallbacks when there's no name; a renamed text file; a damaged PDF; a damaged Word file. 5 tests, no database. 21 tests pass in total. |
| 2. Remove the prototype API: `/interface`, its routes, controllers, schemas, sign-in check and tests | Done | Deleted the auth, jobs and applications routes, controllers and schemas, `middleware/auth.ts`, the `role-matching` placeholder, the old `ok()` response wrapper and `test/api.test.ts`. `/health` now returns `{ "status": "ok" }`. The error tests that borrowed prototype URLs use `/v1` paths or the test's own small app instead. 14 tests pass; the old URLs answer 404. `src/controllers/` is empty until milestone 8. |
| 3. Remove the prototype tables with a new migration; apply it to the test and dev databases | Done | `prisma/schema.prisma` has no models. Migration `20261227141545_drop_prototype_tables`, written with `prisma migrate diff` from the old and new schema, drops `User`, `Job`, `Application` and the `ApplicationStatus` type. Applied to the test database (by `npm test`) and to `dev` (`npm run db:deploy`), after checking again that `dev` had 0 rows. Both now hold only Prisma's `_prisma_migrations` table. Production is untouched: the migration's header says to check it is still empty before deploying there. |
| 4. Check migrations and the health check on a clean database | Done | The "done when" test. Created an empty database (`ai_recruiter_clean_test` on `dev`), ran `migrate deploy` (both migrations applied, leaving only `_prisma_migrations`), started the app against it and got `200 {"status":"ok"}` from `/health`, then deleted the database. New `test/health.test.ts` keeps checking `/health` against the test database on every run. 15 tests pass. CI (milestone 5) can repeat the clean-database check on a fresh Neon branch each run. |
| 5. UUIDv7 ids: the id convention for new tables and a validator for ids in URLs | Done | `schema.prisma` shows the template every table starts from: `id String @id @default(dbgenerated("uuidv7()")) @db.Uuid`, plus `createdAt` and `updatedAt` as `timestamptz`. Checked without a database: Prisma accepts it and writes `"id" UUID NOT NULL DEFAULT uuidv7()`. `schemas/common.schema.ts` has `id` and `idParams`, which refuse anything but a UUIDv7 before any query runs. New `test/ids.test.ts`: the database's ids are UUIDv7s, all different, in creation order; the validator refuses UUIDv4s and junk. 17 tests pass. |
| 6. Cursor pagination helpers | Done | `lib/pagination.ts`: `pageQuery` (`?limit=` 1 to 100, default 20, and `?cursor=`, a UUIDv7), `pageArgs` (Prisma arguments, newest first) and `toPage` (`{ data, nextCursor }`). It asks for "ids below the cursor" instead of using Prisma's own `cursor` option, which returns nothing when the cursor row has been deleted. New `test/pagination.test.ts` (no database), including paging through 45 rows while the cursor row is deleted: every row once, in order. Breaking the helper on purpose twice made the tests fail both times. 21 tests pass. Its Prisma types are first checked against a real table in milestone 6. |
| 7. Docs: plan, README | Done | The plan records the id decision (made by the database with Postgres 18's `uuidv7()`), the migration that drops the prototype tables, and the `?limit=` and `?cursor=` rules for lists. Its layer rules no longer make an exception for the prototype, and "From the current code" became "What came from the prototype". The README drops the "Current prototype API" section and explains ids and paging under "API basics"; its status, structure and `/health` lines are up to date. |

All tasks are done. The "done when" test holds: a clean database ran both migrations and `/health` returned `200 {"status":"ok"}` against it (task 4), and `test/health.test.ts` checks `/health` against the test database on every run. 21 tests pass.

**Next:** push this branch and merge it into `master`. Then milestone 5: API documentation from the Zod schemas at `/v1/docs`, and GitHub Actions running type checks, tests and `npm audit` on every pull request.

## Notes for later

- **Old commits overwrite `.env.test`.** Before commit `bea43c7`, `.env.test` was tracked with throwaway values. Checking out an older commit (or an old branch) replaces your local `.env.test` without warning, and coming back deletes it, because git treats ignored files as safe to overwrite. This happened once while merging milestones 1 and 2. Recreate it with the `neon cs` commands in `.env.test.example`.

- **Remove the `overrides`** in `package.json` when Prisma is upgraded to a version that no longer pins the vulnerable `effect` and `mysql2` versions. Prisma 8 is a separate decision: on 23 December 2026 its newest build on npm's `latest` tag was still a release candidate.
- **App database time limits:** the app's `pg` driver waits forever for a connection by default. Add a connection and query time limit with Sentry in milestone 7, so a stuck database gives a clear error instead of hanging requests. (Kept out of milestone 3 to keep it small.)
- **`sslmode` warning:** the `pg` driver warns that `sslmode=require` will mean weaker certificate checks in its next major version. Before upgrading to `pg` 9, change the URLs to `sslmode=verify-full`.
- **npm install scripts:** npm warns that `prisma`, `@prisma/engines` and `esbuild` have install scripts not yet covered by `allowScripts`. Everything works locally because they were installed earlier. Check it on the first clean `npm ci` in CI (milestone 5).

## Completed milestones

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
