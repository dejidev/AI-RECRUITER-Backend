# Progress

Where the rebuild stands. Update this file in the same commit as the work it describes. The milestones and their "done when" tests are in [TECHNICAL_PLAN.md](TECHNICAL_PLAN.md#milestones).

## Current: milestone 2, new folder structure

Branch: `milestone-2-folder-structure`, built on top of `milestone-1-dev-setup` until that is merged.

**Done when:** the existing tests pass unchanged.

On 26 December 2026 the structure changed from one folder per feature (`src/modules/`) to MVC: one folder per layer (`routes/`, `controllers/`, `services/`, `schemas/`). Tasks 1 to 3 and 6 built the first layout. Tasks 8 to 11 replace it, so the pull request only shows the MVC result.

The prototype code is deleted in milestone 4, so it is only split along the layers, not rewritten. Its handlers move into controllers unchanged, so they still query the database directly. New features follow every layer rule from milestone 8.

| Task | Status | Notes |
| --- | --- | --- |
| 1. Move the auth code into `src/modules/auth/` | Replaced | By task 8. |
| 2. Move the jobs and applications routes into `src/modules/` | Replaced | By tasks 9 and 10. |
| 3. Move resume text extraction into `src/modules/documents/` | Replaced | By task 10. |
| 4. Build housekeeping: clean `dist/` before each build, Neon packages to `devDependencies`, type-check `neon.ts` | Done | New `clean` script; `build` runs it first, so files from moved or deleted code (the old `dist/routes/`) no longer linger. `@neon/config` and `@neon/env` are only used by the Neon CLI, never by the app. `neon.ts` is now type-checked. |
| 5. Run tests on Neon instead of Docker | Done | Docker Desktop was using too much internet data. Tests now use a separate `ai_recruiter_test` database on the Neon `dev` branch, so the test file's "database name must end in `_test`" guard still applies and the tests are unchanged. `.env.test` now holds a password, so it is gitignored; `.env.test.example` explains how to fill it in. `docker-compose.yml` and the `db:up`/`db:down` scripts are gone. Verified with Docker fully stopped: all 6 tests pass (about 85 seconds, against about 15 locally), plain Prisma commands still target `neondb` on `dev`, and the built server answers `/health`. |
| 6. Update the README's structure section | Replaced | By task 11. |
| 7. Switch the plan to MVC | Done | "Code structure" in the technical plan now describes the MVC folders, the rules for each layer and how MVC maps to an API. |
| 8. Auth into MVC folders | Done | `routes/auth.routes.ts` (URLs and rate limit), `controllers/auth.controller.ts` (sign-up and sign-in handlers, unchanged), `schemas/auth.schema.ts` (request validation). Password hashing moved back to `lib/password.ts`, since it is a shared helper. |
| 9. Jobs into MVC folders | Done | `routes/jobs.routes.ts`, `controllers/jobs.controller.ts` (the five handlers, unchanged) and `schemas/jobs.schema.ts`. Handlers that read `:id` are typed `RequestHandler<{ id: string }>`, because Express only works that type out by itself when the handler is written inside the route. |
| 10. Applications and CV parsing into MVC folders; remove `src/modules/` | Done | `routes/applications.routes.ts`, `controllers/applications.controller.ts` (handlers unchanged), `schemas/applications.schema.ts`. CV parsing became `services/resume.service.ts`, the first service. The upload settings moved to `middleware/upload.ts`. The "is the job still open" check stays in the controller because it queries the database. `src/modules/` is gone. |
| 11. Update the README's structure section for MVC | Done | |
| 12. Give Prisma commands 60 seconds to connect | Done | Found during task 8: tests failed with P1001 ("can't reach database"). On a slow internet connection, connecting to Neon took 10 to 39 seconds, and Prisma's command-line tool gives up after 5. `prisma.config.ts` now adds `connect_timeout=60` unless the URL sets its own. This is done in code because `neon checkout` rewrites `.env`. The running app was not affected: its database driver has no connection time limit. |

All tasks are done. The "done when" test holds: `test/` is byte-for-byte the same as in milestone 1, and all 6 tests pass. The prototype's handlers were moved into controllers without changes.

**Next:** push this branch and open its pull request. It is built on milestone 1, so merge milestone 1 first. Milestone 3 (`/v1` routing, the new error format, logging) starts after both are merged.

## Waiting to be merged

### Milestone 1, development setup

Branch `milestone-1-dev-setup`, pushed to GitHub; pull request not opened yet.

| Task | Status | Notes |
| --- | --- | --- |
| 1. Neon `dev` branch for development | Done | Created from `production` with `neon checkout dev --create`. `neon.ts` exempts `dev` from the 7-day expiry that other new branches get. Local `.env` points at `dev`. |
| 2. Fix the npm audit warnings | Done | All 4 came from the `prisma` CLI pinning `effect` 3.20.0 and `mysql2` 3.24.4. npm `overrides` move them to the first fixed versions (3.22.1 and 3.25.0) without upgrading Prisma. Audit reports 0 vulnerabilities; build, Prisma commands and all 6 tests pass. |
| 3. Stop tests from migrating the wrong database | Done | Found while running task 2's tests. `prisma.config.ts` filled `DATABASE_URL_UNPOOLED` in from `.env`, so `npm test` applied migrations to the Neon `dev` branch instead of the local test database (nothing was pending, so nothing changed). It now skips `.env` when the command already sets `DATABASE_URL`. Verified: tests migrate `ai_recruiter_test` on `localhost:5433`, and plain Prisma commands still use `dev`. |
| 4. Add this progress file and update the README for the `dev` branch | Done | |

## Notes for later

- **Remove the `overrides`** in `package.json` when Prisma is upgraded to a version that no longer pins the vulnerable `effect` and `mysql2` versions. Prisma 8 is a separate decision: on 23 December 2026 its newest build on npm's `latest` tag was still a release candidate.
- **App database time limits:** the app's `pg` driver waits forever for a connection by default. Add a connection and query time limit along with logging (milestone 3), so a stuck database gives a clear error instead of hanging requests.
- **`sslmode` warning:** the `pg` driver warns that `sslmode=require` will mean weaker certificate checks in its next major version. Before upgrading to `pg` 9, change the URLs to `sslmode=verify-full`.
- **npm install scripts:** npm warns that `prisma`, `@prisma/engines` and `esbuild` have install scripts not yet covered by `allowScripts`. Everything works locally because they were installed earlier. Check it on the first clean `npm ci` in CI (milestone 5).

## Completed milestones

None yet.
