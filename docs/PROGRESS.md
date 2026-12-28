# Progress

Where the rebuild stands. Update this file in the same commit as the work it describes. The milestones and their "done when" tests are in [TECHNICAL_PLAN.md](TECHNICAL_PLAN.md#milestones).

## Current: milestone 8, sign-up and sign-in

Branch: `milestone-8-sign-in`, from `master`.

**Done when:** refresh-token rotation and reuse detection are tested.

Decisions for this milestone:

- **Sign-up doesn't sign you in.** It gives the same answer whether the email is new or already has an account, as the security rules require, so it can't return tokens; the app signs in next. Emailing the owner of a used address comes with email sending in milestone 9.
- **Signing in before the email is verified is allowed for now.** Verification arrives in milestone 9, which decides what an unverified account can't do.
- **Refresh tokens are worked out, not stored.** Each one is computed from the session id, a counter that goes up at every refresh, a random value kept with the session, and a key derived from `JWT_SECRET`. The database never holds a usable token, as planned, and the server can still recognise an old token, so a reused one is caught however old it is, without keeping every token ever issued.
- **Two refreshes at the same moment are not theft.** Two browser tabs can refresh with the same token at once. Within 10 seconds of a refresh, the previous token gets the same new token back instead of ending every session.
- **Signing out takes effect at once.** Every signed-in request checks that its session still exists and that the account is active (one database query), so a signed-out device, or a suspended account, can't keep using a 15-minute access token.
- **The refresh cookie is `SameSite=Strict`, sent only to `/v1/auth/refresh`.** In production the frontend and the API need to share a site (for example `app.` and `api.` on one domain), because browsers block cookies between unrelated sites.
- **`jsonwebtoken`**, already installed, signs the access tokens (HS256 only).

| Task | Status | Notes |
| --- | --- | --- |
| 1. User and Session tables | Done | Migration `add_users_and_sessions`. User: email (unique, stored trimmed and lowercased), password hash, name, optional phone in international format, kind (member or staff), status (active, suspended or banned), and when the email was verified. Session: one per signed-in device, with the refresh counter and secret, expiry, browser and IP address; deleted with its user. Database checks back up the email, name, phone and secret rules (`test/users-table.test.ts`). |
| 2. Tokens: access tokens (15 minutes) and refresh tokens (30 days, a new one at each use) | Done | `lib/tokens.ts`. Access tokens: HS256 JWTs naming the user, the session and the staff flag; other algorithms, other keys, altered or expired tokens are refused. Refresh tokens: `<session id>.<generation>.<signature>`, an HMAC with a server key and the session's secret, so any generation can be checked without storing tokens. Each use has its own key, derived from `JWT_SECRET`. `test/tokens.test.ts`; leaving the session's secret out of the signature fails it. |
| 3. `POST /v1/auth/sign-up` and `/sign-in`, with their API docs | Done | The first `routes/`, `controllers/`, `services/` and `schemas/` files for a feature (`auth`, and `me.schema.ts` for the user's view). Sign-up answers `202` with the same message for a new or a used address, and changes nothing on an existing account; passwords are 10 to 128 characters. Sign-in returns the access token and the user and sets the refresh cookie; a wrong password and an unknown email get the same `INVALID_CREDENTIALS` answer, and an unknown email still costs a password check, so timing doesn't tell them apart. Suspended and banned accounts get `ACCOUNT_DISABLED`, only with the right password. Staff can't sign in until two-step verification (milestone 12). Limits per IP: 20 sign-ups an hour, 30 sign-ins in 15 minutes. `test/auth.test.ts`. |
| 4. Sign-in check for routes, `GET /v1/me` and `PATCH /v1/me` | Done | `middleware/auth.ts`: `requireAuth` checks the access token, then (one query) that its session still exists, hasn't expired and belongs to the token's user, and that the account is active; it sets `req.auth`. 401s carry `WWW-Authenticate: Bearer`, with `error="invalid_token"` when a token was sent. `GET /v1/me` returns the user; `PATCH /v1/me` changes the name and phone number only. The API docs describe the bearer token. `test/me.test.ts`; ignoring session expiry fails it. |
| 5. `POST /v1/auth/refresh` with reuse detection, and `/sign-out` | Done | The "done when" test passes (`test/sessions.test.ts`). Refresh reads only the cookie, returns a new access token and a new cookie, and extends the session by 30 days. A token of an earlier generation ends every session of that user; junk, forged tokens and unknown sessions are just refused. Two refreshes with the same token within 10 seconds both get the same new token, and only one moves the session on. A refused token's cookie is removed. Sign-out ends only this session. CORS now allows credentials, so browsers send the cookie, and exposes `X-Request-Id`. Turning off reuse detection fails 2 tests; turning off the 10 seconds fails 1. Full suite: 98 tests, 97 pass, 1 skipped on Windows. |
| 6. Docs: plan, README, settings examples | Done | Plan: how sessions work now (the session check on every request, computed refresh tokens, the 10 seconds, sign-up not signing in, one site for frontend and API), production needing a custom domain, and decision rows. README: what's built, signing in under API basics, the folder list. `.env.example`: changing `JWT_SECRET` signs everybody out. The migration is applied to the `dev` database too. |

All tasks are done. The "done when" test holds: refresh-token rotation and reuse detection are tested (`test/sessions.test.ts`).

**Next:** CI on the branch, merge into `master`, then milestone 9: email sending with Resend through the queue, email templates, email verification and resend.

## Notes for later

- **Expired sessions stay in the table** until their refresh token comes back. Add a daily clean-up job for them (with the file clean-up), once the worker has scheduled jobs.
- **Milestone 9: email the owner when someone signs up with their address**, and decide what an unverified account can't do.
- **Sign-in limits are per IP address**, and many people on Nigerian mobile networks share one. Milestone 10's per-account limits and lockout should carry most of the weight.
- **Production file storage before launch:** create the `documents` bucket on the `production` branch, pull its keys into the host's settings, and run `npm run check:storage` there. Check Neon Object Storage's free allowance and prices first (neon.com was unreachable when it was chosen).
- **Protect the `production` Neon branch before launch.** CI's API key can change or delete anything in the project, `production` included. Protected branches need a paid Neon plan; the other option is a separate Neon project for CI.
- **Old commits overwrite `.env.test`.** Before commit `bea43c7`, `.env.test` was tracked with throwaway values. Checking out an older commit (or an old branch) replaces your local `.env.test` without warning, and coming back deletes it, because git treats ignored files as safe to overwrite. This happened once while merging milestones 1 and 2. Recreate it with the `neon cs` commands in `.env.test.example`.
- **Remove the `overrides`** in `package.json` when Prisma is upgraded to a version that no longer pins the vulnerable `effect` and `mysql2` versions. Prisma 8 is a separate decision: on 23 December 2026 its newest build on npm's `latest` tag was still a release candidate.
- **`sslmode` warning:** the `pg` driver warns that `sslmode=require` will mean weaker certificate checks in its next major version. Before upgrading to `pg` 9, change the URLs to `sslmode=verify-full`.

## Completed milestones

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
