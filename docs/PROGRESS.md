# Progress

Where the rebuild stands. Update this file in the same commit as the work it describes. The milestones and their "done when" tests are in [TECHNICAL_PLAN.md](TECHNICAL_PLAN.md#milestones).

## Current: milestone 1, development setup

Branch: `milestone-1-dev-setup`

**Done when:** local work uses the Neon `dev` branch, the production branch is untouched, and `npm audit` reports no high-severity issues.

| Task | Status | Notes |
| --- | --- | --- |
| 1. Neon `dev` branch for development | Done | Created from `production` with `neon checkout dev --create`. `neon.ts` exempts `dev` from the 7-day expiry that other new branches get. Local `.env` points at `dev`. |
| 2. Fix the npm audit warnings | Done | All 4 came from the `prisma` CLI pinning `effect` 3.20.0 and `mysql2` 3.24.4. npm `overrides` move them to the first fixed versions (3.22.1 and 3.25.0) without upgrading Prisma. Audit reports 0 vulnerabilities; build, Prisma commands and all 6 tests pass. |
| 3. Stop tests from migrating the wrong database | Done | Found while running task 2's tests. `prisma.config.ts` filled `DATABASE_URL_UNPOOLED` in from `.env`, so `npm test` applied migrations to the Neon `dev` branch instead of the local test database (nothing was pending, so nothing changed). It now skips `.env` when the command already sets `DATABASE_URL`. Verified: tests migrate `ai_recruiter_test` on `localhost:5433`, and plain Prisma commands still use `dev`. |
| 4. Add this progress file and update the README for the `dev` branch | Done | |

Next: open the pull request for milestone 1.

## Notes for later

- **Remove the `overrides`** in `package.json` when Prisma is upgraded to a version that no longer pins the vulnerable `effect` and `mysql2` versions. Prisma 8 is a separate decision: on 23 December 2026 its newest build on npm's `latest` tag was still a release candidate.
- **`@neon/config` and `@neon/env`** were added to `dependencies` by `neon init`. `@neon/config` is only used by `neon.ts`, so it can probably move to `devDependencies` during milestone 2.

## Completed milestones

None yet.
