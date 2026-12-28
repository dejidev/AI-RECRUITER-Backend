# Progress

Where the rebuild stands. Update this file in the same commit as the work it describes. The milestones and their "done when" tests are in [TECHNICAL_PLAN.md](TECHNICAL_PLAN.md#milestones).

## Current: milestone 9, email sending and verification

Branch: `milestone-9-email`, from `master`.

**Done when:** verification works end to end with a fake email provider.

Decisions for this milestone:

- **Resend through its HTTP API, with no package.** Sending is one HTTPS request, so `fetch` does it and nothing needs downloading. A test stands in for Resend with a small local server.
- **`EMAIL_DRIVER` says how email goes out:** `resend` for real sending, `log` for local work (the email, link included, is written to the worker's log), `memory` for tests. Required, like `STORAGE_DRIVER`, so production can't quietly skip sending.
- **Emails are sent by the worker, never during a request.** Jobs carry only the user's id. The worker makes the link when it sends, so no usable link ever sits in the queue's table.
- **Email links are single-use random tokens**, stored as SHA-256 hashes in a new `EmailToken` table, as planned. A verification link lasts 24 hours. Asking for a new one doesn't cancel the old one, so a retried send can't break a link already delivered; confirming removes them all.
- **Links open the frontend** (`<FRONTEND_URL>/verify-email?token=...`), which sends the token to the API. Opening a link changes nothing by itself, so email scanners that open links can't confirm an address.
- **Sign-up with a used address emails its owner** ("someone tried to sign up with your email", with sign-in and forgot-password links), at most once an hour per account. It never sends a verification link: confirming an account someone else created with your address would hand it to them.
- **What an unverified account can't do** is in the scope already: post a job or apply. Each gets the check when it's built (milestones 14 and up). Signing in stays allowed.

| Task | Status | Notes |
| --- | --- | --- |
| 1. Email sender: Resend, log and memory drivers, and their settings | Done | `lib/email.ts`. Resend through `fetch`, with an idempotency key so a retried job can't send twice; a refused email throws with only the status and Resend's error name, because its message can repeat the address. `EMAIL_DRIVER` is required; `resend` also needs `EMAIL_FROM` and `RESEND_API_KEY`, or the app won't start. Added to `.env.example`, `.env.test.example` and CI, and to your local `.env` (`log`) and `.env.test` (`memory`). `test/email.test.ts`, with a local stand-in for Resend (`test/fake-resend.ts`). |
| 2. Email templates: a shared layout, the verification email and the sign-up notice | Done | A new `src/emails/` folder. `layout.ts`: every email in plain text and simple HTML (inline styles, no images or scripts), with everything escaped, and links to frontend pages relative to `FRONTEND_URL`. `account.ts`: the verification email (a 24-hour link to `/verify-email?token=...`) and the sign-up notice (links to `/sign-in` and `/forgot-password`). Neither uses the name: whoever signed up typed it, and they may not own the address, so it could carry their message to its owner. `test/emails.test.ts`. |
| 3. `EmailToken` table, and making and using tokens | Done | Migration `add_email_tokens`: the token's SHA-256 (checked by the database), its purpose (`verify_email` for now), the address it was sent to, and its expiry; deleted with the user. `services/email-tokens.service.ts`: a token works once, even when used twice at the same moment, and only while the account still has the address it was sent to; using one removes the user's others for the same purpose. `test/email-tokens.test.ts`; dropping the single-use claim fails it. |
| 4. Email jobs in the worker, queued by sign-up | Done | Two jobs, `email.verify-address` and `email.sign-up-attempt`, carrying only the user's id; up to 5 more tries over about 15 minutes. `services/account-emails.service.ts` looks the user up when the job runs, so the email goes to the account's address then; a confirmed address or a deleted account gets nothing. A new link at each try (no idempotency key, since the emails differ); the notice has one, so a retry can't send it twice. Sign-up queues the verification email for a new account, or the notice for a used address, at most once an hour per account (`sendJobOnce`, pg-boss's throttling). If queueing fails, sign-up still answers the same: the failure is logged and reported. The API's queue connection now stops with the server, and in tests. `test/account-emails.test.ts`; removing the hourly limit fails it. |
| 5. `POST /v1/auth/verify-email` and `/verify-email/resend`, tested end to end with the worker | Done | The "done when" test passes. `verify-email` (no sign-in) takes the link's token: `204`, or `INVALID_TOKEN` for an unknown, used or expired link, or one sent to an address the account no longer has. `resend` (signed in) queues a new link: `202`, `EMAIL_ALREADY_VERIFIED`, or `429` within the same minute. In `test/worker.test.ts`, so only one worker runs during the tests: sign-up, the worker emails the link through a fake Resend, the link confirms the address and works once; signing up again with the address sends its owner the notice; asking again sends a new link, once a minute. Endpoint refusals in `test/verify-email.test.ts`. Not saving the confirmation fails 2 tests. |
| 6. Docs: plan, README, settings examples | Done | Plan: Resend with `fetch` and `EMAIL_DRIVER`, the `emails/` folder, how email links work, the verification rule, email jobs in the worker and `sendJobOnce`, the worker's email settings in production, and decision rows. README: what's built, Resend in the stack, `EMAIL_DRIVER=log` for local work, the folder list, and the frontend pages emails link to. `.env.example` has the email settings (task 1). The migration is applied to the `dev` database. |

All tasks are done. The "done when" test holds: verification works end to end with a fake email provider (`test/worker.test.ts`).

**Next:** CI on the branch, merge into `master`, then milestone 10: new password rules with the breach check, forgot and reset password, change password, sign-in lockout, Turnstile.

## Notes for later

- **Before sending real email:** create a Resend account, verify a domain there (Resend's free test sender only delivers to the account owner's address), and set `EMAIL_DRIVER=resend`, `EMAIL_FROM` and `RESEND_API_KEY` for the worker.
- **Milestone 10: resetting a password should also confirm the address**, since the reset link proves the person reads that mailbox.
- **Expired sessions stay in the table** until their refresh token comes back. Add a daily clean-up job for them (with the file clean-up), once the worker has scheduled jobs.
- **Sign-in limits are per IP address**, and many people on Nigerian mobile networks share one. Milestone 10's per-account limits and lockout should carry most of the weight.
- **Production file storage before launch:** create the `documents` bucket on the `production` branch, pull its keys into the host's settings, and run `npm run check:storage` there. Check Neon Object Storage's free allowance and prices first (neon.com was unreachable when it was chosen).
- **Protect the `production` Neon branch before launch.** CI's API key can change or delete anything in the project, `production` included. Protected branches need a paid Neon plan; the other option is a separate Neon project for CI.
- **Old commits overwrite `.env.test`.** Before commit `bea43c7`, `.env.test` was tracked with throwaway values. Checking out an older commit (or an old branch) replaces your local `.env.test` without warning, and coming back deletes it, because git treats ignored files as safe to overwrite. This happened once while merging milestones 1 and 2. Recreate it with the `neon cs` commands in `.env.test.example`.
- **Remove the `overrides`** in `package.json` when Prisma is upgraded to a version that no longer pins the vulnerable `effect` and `mysql2` versions. Prisma 8 is a separate decision: on 23 December 2026 its newest build on npm's `latest` tag was still a release candidate.
- **`sslmode` warning:** the `pg` driver warns that `sslmode=require` will mean weaker certificate checks in its next major version. Before upgrading to `pg` 9, change the URLs to `sslmode=verify-full`.

## Completed milestones

### Milestone 8, sign-up and sign-in

Merged into `master` on 28 December 2026; CI then passed on `master` with all 98 tests. The "done when" test held: refresh-token rotation and reuse detection are tested (`test/sessions.test.ts`).

| Task | Status | Notes |
| --- | --- | --- |
| 1. User and Session tables | Done | Migration `add_users_and_sessions`, with database checks on email, name, phone and the session secret. |
| 2. Tokens | Done | `lib/tokens.ts`: 15-minute HS256 access tokens; refresh tokens computed from the session id, a counter, the session's secret and a server key, so none is stored and any old one is recognised. |
| 3. Sign-up and sign-in | Done | Sign-up gives the same `202` answer for a new or a used address; sign-in gives the same `INVALID_CREDENTIALS` answer for a wrong password or an unknown email. Staff can't sign in until two-step verification. |
| 4. Sign-in check, `GET`/`PATCH /v1/me` | Done | `requireAuth` checks the token and, in one query, the session and the account, so signing out works at once. |
| 5. Refresh and sign-out | Done | A reused refresh token ends every session of the user; two refreshes within 10 seconds share one new token. CORS allows credentials. |
| 6. Docs | Done | Plan, README and `.env.example`. Production needs the frontend and API on one site. |

### Milestone 7, job queue and worker

Merged into `master` on 28 December 2026; CI then passed on `master` with all 67 tests. The "done when" test held: a test job runs in the worker (`test/worker.test.ts`), and the app runs with or without Sentry (`test/sentry.test.ts`).

| Task | Status | Notes |
| --- | --- | --- |
| 1. Database time limits | Done | `lib/db.ts`: 60 seconds to connect and 30 for each query, so an outage gives errors instead of requests that hang. Neon's pooler ignores the database's own `statement_timeout`, so the app keeps them. |
| 2. Sentry | Done | `@sentry/node` 11, off without `SENTRY_DSN`. Only unexpected errors, tagged with the request id; Sentry 11's default collection of headers, cookies, bodies, query strings and user details is turned off, and a test checks none reach it. |
| 3. Queue module | Done | pg-boss 12 in its own `pgboss` schema, on the direct URL. `queue/jobs.ts` lists every job with its data type and retry settings; `sendJob` sends them. |
| 4. Worker process | Done | `src/worker.ts` (`npm run worker`): retries, logs each attempt, reports only a job's last failure to Sentry, lets running jobs finish for up to 30 seconds when stopped. |
| 5. Docs | Done | Plan and README describe the queue, the worker, Sentry and the time limits. |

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
