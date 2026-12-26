# Progress

Where the rebuild stands. Update this file in the same commit as the work it describes. The milestones and their "done when" tests are in [TECHNICAL_PLAN.md](TECHNICAL_PLAN.md#milestones).

## Current: milestone 2, new folder structure

Branch: `milestone-2-folder-structure`, built on top of `milestone-1-dev-setup` until that is merged.

**Done when:** the existing tests pass unchanged.

The prototype routes are deleted in milestone 4, so this milestone only moves them. Splitting code into `routes.ts`, `service.ts` and `schemas.ts` starts with the new features from milestone 8.

| Task | Status | Notes |
| --- | --- | --- |
| 1. Move the auth code into `src/modules/auth/` | Done | `routes/auth.ts` became `modules/auth/routes.ts`, and `lib/password.ts` became `modules/auth/password.ts`. Only import paths changed. |
| 2. Move the jobs and applications routes into `src/modules/` | Done | Now `modules/jobs/routes.ts` and `modules/applications/routes.ts`; `src/routes/` is gone. The applications file stays whole even though its recruiter-side routes belong in `pipeline/` in the new design, because milestone 4 deletes it. |
| 3. Move resume text extraction into `src/modules/documents/` | Done | `lib/resume.ts` became `modules/documents/resume.ts`. `src/lib/` now holds only shared code (`db.ts`, `http.ts`). |
| 4. Build housekeeping: clean `dist/` before each build, Neon packages to `devDependencies`, type-check `neon.ts` | Done | New `clean` script; `build` runs it first, so files from moved or deleted code (the old `dist/routes/`) no longer linger. `@neon/config` and `@neon/env` are only used by the Neon CLI, never by the app. `neon.ts` is now type-checked. |
| 5. Run tests on Neon instead of Docker | Done | Docker Desktop was using too much internet data. Tests now use a separate `ai_recruiter_test` database on the Neon `dev` branch, so the test file's "database name must end in `_test`" guard still applies and the tests are unchanged. `.env.test` now holds a password, so it is gitignored; `.env.test.example` explains how to fill it in. `docker-compose.yml` and the `db:up`/`db:down` scripts are gone. Verified with Docker fully stopped: all 6 tests pass (about 85 seconds, against about 15 locally), plain Prisma commands still target `neondb` on `dev`, and the built server answers `/health`. |
| 6. Update the README's structure section | Done | The Docker parts of the README changed with task 5. |

All tasks are done. The "done when" test holds: `test/` is byte-for-byte the same as in milestone 1, and all 6 tests pass. Source changes are only file moves and import paths.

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
- **npm install scripts:** npm warns that `prisma`, `@prisma/engines` and `esbuild` have install scripts not yet covered by `allowScripts`. Everything works locally because they were installed earlier. Check it on the first clean `npm ci` in CI (milestone 5).

## Completed milestones

None yet.
