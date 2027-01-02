# AI Recruiter API

[![CI](https://github.com/dejidev/AI-RECRUITER-Backend/actions/workflows/ci.yml/badge.svg)](https://github.com/dejidev/AI-RECRUITER-Backend/actions/workflows/ci.yml)

Backend for AI Recruiter: a free job board for Nigeria, with a paid AI hiring tool for recruiters.

- **Job seekers** build a profile, search jobs and apply with one click, for free.
- **Hiring accounts** (companies, agencies and individuals hiring for personal needs) post jobs for free, run their hiring pipeline, schedule interviews and import CVs from anywhere.
- **AI screening** reads every resume, scores it against the job and explains the score. Recruiters pay a subscription for it, after a free trial.
- **Platform staff** verify companies, moderate jobs, merge duplicate accounts and handle reports and billing.

The AI ranks candidates and explains why. It never rejects anyone; a person makes every hiring decision.

## Project status

**The backend is being rebuilt, milestone by milestone.** The early prototype that served the first version of the frontend was removed in milestone 4, and that frontend is being replaced too. The new backend follows the plan in `docs/`:

| Document | What it covers |
| --- | --- |
| [docs/SCOPE.md](docs/SCOPE.md) | What the product does: roles, business model, features, roadmap and open questions |
| [docs/TECHNICAL_PLAN.md](docs/TECHNICAL_PLAN.md) | How it's built: architecture, data model, every API endpoint, CV storage, AI screening, security and the build milestones |
| [docs/PROGRESS.md](docs/PROGRESS.md) | Which milestone and task are in progress, and notes for later |
| [docs/frontend/](docs/frontend/README.md) | A guide for building the frontend: conventions, sign-in, every page and flow, and a reference of every endpoint |

Read both before changing code. When a decision changes, update those documents on the same branch.

### Milestones

The build is split into 40 small milestones in 11 phases. Each milestone is one branch, merged into `master` once CI passes on it. The full list, with what "done" means for each, is in the technical plan under "Milestones".

| Phase | Milestones | Status |
| --- | --- | --- |
| 1. Foundations: structure, `/v1` API, docs, CI, file storage, job queue | 1–7 | Done |
| 2. Identity: accounts, passwords, email changes, two-step verification, staff | 8–13 | Done |
| 3. Hiring accounts: companies, agencies, individuals, teams | 14–16 | Done |
| 4. Jobs: posting, stages, lifecycle, public search | 17–20 | In progress: milestone 20 next |
| 5. Job seekers: profiles, resumes, applying | 21–22 | Planned |
| 6. Pipeline: candidates, CV import, notifications, data rights | 23–27 | Planned |
| 7. AI screening: credits, scoring, batch screening | 28–30 | Planned |
| 8. Interviews: scheduling, reminders, scorecards | 31–32 | Planned |
| 9. Billing: Paystack subscriptions | 33–34 | Planned |
| 10. Admin: staff tools, moderation, merges | 35–37 | Planned |
| 11. Launch: hardening and production deploy | 38–40 | Planned |

Already done: the database on Neon Postgres (pooled connection for the app, direct for migrations), the MVC folder structure, the `/v1` router, one error format, request logging, UUIDv7 ids, cursor pagination helpers, API docs generated from the code, CI on every push, file storage (the first table, `Document`; uploads to Neon Object Storage, each file stored once per owner; 5-minute download links), time limits on database calls, error alerts with Sentry, and a job queue with a background worker. And the first features: sign-up, sign-in, refresh and sign-out (`/v1/auth`), the signed-in user's own details (`GET` and `PATCH /v1/me`), with users and their signed-in devices in the `User` and `Session` tables, and email: the worker sends it through Resend, starting with the link that confirms a new account's address.

## Tech stack

| Area | Technology |
| --- | --- |
| Runtime | Node 22.12+, TypeScript, Express 5 |
| Database | PostgreSQL on [Neon](https://neon.com), Prisma 7 with the `pg` driver |
| Validation | Zod |
| Logging | pino: JSON lines by default, readable lines with `LOG_FORMAT=pretty` |
| File storage | [Neon Object Storage](https://neon.com/docs/storage/overview) through its S3 API, requests signed with `aws4fetch` |
| Job queue | [pg-boss](https://github.com/timgit/pg-boss) on the same Postgres, run by a separate worker process |
| Error alerts | Sentry (`@sentry/node`), off unless `SENTRY_DSN` is set; no personal data is sent |
| Email | [Resend](https://resend.com), through its HTTP API, sent by the worker |
| CAPTCHA | [Cloudflare Turnstile](https://developers.cloudflare.com/turnstile/) on sign-up and forgot-password, checked with `fetch` |
| Breached passwords | [Have I Been Pwned](https://haveibeenpwned.com/API/v3#PwnedPasswords)'s range API, which only receives the first 5 characters of a hash |
| Chosen, not built yet | Claude API (AI screening), Paystack (payments), Render (hosting) |

These were confirmed on 22 December 2026; see "Confirmed decisions" in the technical plan.

## Getting started

You need Node 22.12 or newer and the Neon CLI (`npm i -g neon`), signed in to the Neon project. Everything runs on Neon: there's no local database to install.

### 1. Install

```bash
npm install
```

### 2. Set up the environment

Copy the example file:

```bash
cp .env.example .env
```

Then fill in `.env`:

- **Database:** run `neon checkout dev`. It writes `DATABASE_URL` (pooled, used by the app) and `DATABASE_URL_UNPOOLED` (direct, used by migrations) for the `dev` branch.
- **`JWT_SECRET`:** at least 32 random characters. The example file shows a command that generates one. Sign-in tokens are made with it, so changing it signs everybody out.
- **`ENCRYPTION_KEY`:** 32 random bytes in base64 (the example file shows the command). It encrypts two-step verification secrets, so keep it safe and never change it on a server with users: losing it breaks everyone's two-step verification.
- **Logs:** the example file sets `LOG_FORMAT=pretty`, which prints short, readable lines. Leave it out on the server, where JSON lines are easier to search.
- **Files:** `STORAGE_DRIVER=memory` works with no account, but uploads are lost when the server stops. To use the `dev` branch's `documents` bucket, run `neon env pull --branch dev -s object-storage --file <a file outside the repo>`, copy the four `AWS_*` lines into `.env`, set `STORAGE_DRIVER=s3` and `STORAGE_BUCKET=documents`, then run `npm run check:storage`. Those keys work only for `dev`.
- **CAPTCHA:** `CAPTCHA_DRIVER=off` lets sign-up and forgot-password through without one, for local work. To check it for real, make a widget in the Cloudflare dashboard (Turnstile), set `CAPTCHA_DRIVER=turnstile` and `TURNSTILE_SECRET_KEY`, and give the frontend the widget's site key. `.env.example` lists Cloudflare's test keys.
- **Email:** `EMAIL_DRIVER=log` needs no account: the worker (`npm run dev:worker`) writes each email to its log instead of sending it, so you can open the links yourself. To really send, create a [Resend](https://resend.com) account, verify a domain there, and set `EMAIL_DRIVER=resend`, `EMAIL_FROM` and `RESEND_API_KEY`.

Never commit `.env`. It's already in `.gitignore`.

> Work against the shared Neon `dev` branch, never `production`: run `neon checkout dev`, which points `.env` at it. The `dev` branch never expires. Any other branch you create with `neon checkout <name> --create` expires after 7 days, which suits short experiments.

### 3. Create the tables and start

```bash
npx prisma generate      # builds the database client
npm run db:deploy        # applies migrations
npm run dev              # http://localhost:8080, restarts on changes
npm run dev:worker       # in a second terminal: runs background jobs, such as sending email
```

`GET /health` returns `{"status":"ok"}` when the server and database are working. The API docs are at http://localhost:8080/v1/docs/.

### 4. Run the tests

The tests use their own database, `ai_recruiter_test`, on the Neon `dev` branch, and may delete anything in it. `npm test` refuses to start, before migrations or tests touch anything, unless both database URLs point at a database whose name ends in `_test`.

```bash
cp .env.test.example .env.test
```

Then fill in the two URLs in `.env.test` using the `neon cs` commands written in that file, and run `npm test`. Never commit `.env.test`: like `.env`, it holds a password and is in `.gitignore`. A full run takes about a minute, because every query goes to Neon's servers in the US.

On GitHub, CI runs the same tests on every push to any branch, and on pull requests, on a fresh Neon branch it creates and deletes each time (see `.github/workflows/ci.yml`). It runs on GitHub's computers, so it uses none of your internet data.

## Scripts

| Command | Does |
| --- | --- |
| `npm run dev` | Start the API and restart on file changes |
| `npm run build` | Empty `dist/`, generate the Prisma client and compile TypeScript into `dist/` |
| `npm run dev:worker` | Start the background worker and restart on file changes |
| `npm start` | Run the compiled API |
| `npm run worker` | Run the compiled background worker |
| `npm run typecheck` | Type-check without building |
| `npm test` | Check the database is a test one, apply migrations, then run every test (see step 4) |
| `npm run db:migrate` | Create a migration after editing `prisma/schema.prisma`, then run `npx prisma generate` |
| `npm run db:deploy` | Apply migrations to the database in `.env` |
| `npm run db:studio` | Browse the database in Prisma Studio |
| `npm run docs:api` | Write `docs/frontend/api-reference.md` from the OpenAPI document. Run it after changing an endpoint |
| `npm run check:storage` | Upload, download and delete a small file in the bucket set in `.env`, to check the storage keys |
| `npm run staff:super-admin -- <email> "<name>"` | Create a super admin, a staff account with every permission, in the database in `DATABASE_URL` (one set in the shell wins over `.env`). It asks for the password twice; the new super admin then signs in and turns on two-step verification |

## Project structure

The code follows MVC, with one folder per layer:

```
src/
  app.ts, server.ts   Express setup and startup
  worker.ts           the background worker: runs queued jobs
  instrument.ts       loaded first (node --import): starts Sentry when SENTRY_DSN is set
  env.ts              environment validation
  routes/             which URL goes to which controller, and each route's API docs;
                      index.ts holds the /v1 API, docs.routes.ts the OpenAPI document
  controllers/        handle each request and send the JSON response
  services/           business rules (today: sign-up and sign-in, the user's own details,
                      email links and account emails, stored files, CV text extraction)
  schemas/            request validation (Zod); common.schema.ts checks ids
  middleware/         sign-in check, request logging, errors, rate limits, uploads
  queue/              background jobs: jobs.ts lists them, handlers.ts does them
  emails/             email templates, in plain text and HTML
  lib/                shared helpers: database client, logger, error codes, pagination,
                      OpenAPI building blocks, password hashing, sign-in tokens, file types,
                      file storage, job queue, email sending, Sentry
prisma/
  schema.prisma       the models: every table and relation, and the template for new ones
  migrations/
test/                 tests, and the check that they only run on a *_test database
scripts/              run by hand, such as check-storage.ts and api-reference.ts
docs/                 product scope, technical plan, progress, the frontend guide
.github/workflows/    CI
neon.ts               Neon project configuration
```

Each feature has one file per layer, named after it. Jobs, for example, will be `routes/jobs.routes.ts`, `controllers/jobs.controller.ts`, `services/jobs.service.ts` and `schemas/jobs.schema.ts`.

A request travels: route → middleware → controller → service → database, and the controller sends back the result. In an API, the "view" of MVC is that JSON response; the screens are the separate frontend.

The other features in the plan (accounts, seekers, pipeline, ai, interviews, billing, notifications, admin) add their files as their milestones arrive, including their background jobs in `queue/`. See "Code structure" in the technical plan for the rules each layer follows.

## API basics

- **New endpoints live under `/v1`.** A path that doesn't exist answers 404 in the standard error format. `GET /health` stays at the root for the host's checks.
- **Signing in.** `POST /v1/auth/sign-in` returns an access token, sent as `Authorization: Bearer <token>` and valid for 15 minutes, and sets a refresh token cookie. `POST /v1/auth/refresh` swaps that cookie for a new access token (and a new cookie). The frontend calls the API with `credentials: "include"` so browsers keep and send the cookie. Each refresh token works once: an old one used again ends every session of that user.
- **Email links open frontend pages:** `/verify-email?token=...` (from sign-up), `/reset-password?token=...` (from forgot-password), `/confirm-email-change?token=...` (sent to a new address), `/undo-email-change?token=...` (sent to the old one), `/invitation?token=...` (an invitation to a hiring account), `/sign-in` and `/forgot-password`. The page sends the token to the matching endpoint (`POST /v1/auth/verify-email`, `/v1/auth/reset-password`, `/v1/me/change-email/confirm` or `/v1/me/change-email/undo`); opening a link changes nothing by itself, so email scanners that open links can't use them up.
- **Forms open to anyone need a CAPTCHA.** Sign-up and forgot-password take the Turnstile widget's token as `captchaToken`. A refused one is `CAPTCHA_FAILED`: reset the widget so the person can try again.
- **Sign-in also sets a `device_id` cookie**, sent only to sign-in, so a sign-in from a browser the account hasn't used emails the owner. The frontend needs nothing extra for it.
- **Two-step verification:** for an account that has it on, a right password answers `202` with a `challengeToken` instead of tokens. Send it with the authenticator app's 6-digit `code` (or a `recoveryCode`) to `POST /v1/auth/sign-in/two-step`, which answers like sign-in. The challenge lasts 5 minutes; a `401` there means starting again from the password.
- **Staff tools live under `/v1/admin`**, each needing a staff permission (`GET /v1/admin/me` lists yours). Until a staff member turns on two-step verification they answer `403` with `TWO_STEP_REQUIRED`; after that, every staff sign-in needs a code, and a staff session ends 12 hours after signing in.
- **Hiring accounts live under `/v1/accounts`**: a company, an agency or an individual hiring for themselves. Whoever creates one is its owner; `GET /v1/accounts` lists yours with your role in each. Before creating a company, check `GET /v1/accounts/lookup?q=` with its name, website or a work email address, to find one that already exists. A logo's `logoUrl` is public and can go straight into `<img>`; upload it as `multipart/form-data` with the file in the `logo` field.
- **Teams:** owners, admins and lead hiring managers invite people with `POST /v1/accounts/:accountId/invitations` (to roles below their own). The email links to `/invitation?token=...`: that page shows the invitation (`GET /v1/invitations/:token`), and the person signs in, or signs up, with the invited address, then accepts (`POST /v1/invitations/:token/accept`). `GET /v1/accounts/:accountId/members` lists the team. People can also find a company with `GET /v1/accounts/lookup` and ask to join it (`POST /v1/accounts/:accountId/join-requests`), for the owner and admins to approve; once an owner or admin has verified the account's domain (`POST /v1/accounts/:accountId/domain-verification`, a code sent to an address there), people with a confirmed email at that domain join at once. A `403` from an account route says which roles may do it.
- **Jobs:** owners, admins and lead hiring managers create drafts with `POST /v1/accounts/:accountId/jobs`; only the title is required, so a long form can be saved as people go. `GET` lists the jobs the caller may see (all of them for the owner and admins, a lead's own), and `GET`, `PATCH` and `DELETE …/jobs/:jobId` read, edit and delete one (drafts only). Category and location ids come from the public lists `GET /v1/meta/categories` and `/v1/meta/locations`; `/v1/meta/skills` suggests skill names. Pay is in whole units of the currency, naira unless set. Each job has its own stages, a copy of the pipeline template changed through `…/jobs/:jobId/stages`; up to 10 screening questions with optional dealbreakers (`…/questions`); and a team (`…/team`) of team members and other leads who see the job without editing it. `POST …/jobs/:jobId/publish` puts a complete job live, or first into the staff review queue (`/v1/admin/jobs`) for unverified accounts, individuals, domestic work and jobs whose text asks applicants for money. Jobs can then be paused, resumed, closed (filled or cancelled) and duplicated; the worker expires them within an hour of their deadline day ending.
- **Repeated wrong passwords slow sign-in down**, then pause it for 15 minutes: the answer is `429` with a `Retry-After` header in seconds. "Forgot password" works during a pause and ends it.
- **The API docs are generated from the code**, from the same Zod schemas that check requests, so they can't drift from it. Browse them at `/v1/docs/`; the OpenAPI document itself is at `/v1/openapi.json`, for generating a typed client in the frontend.
- **Every response has an `X-Request-Id` header.** The same id appears on the request's log line, so one request can be traced from a bug report to the logs.
- **Ids are UUIDv7s**, such as `0193f8c4-7a1e-7c3b-9d2e-4f5a6b7c8d9e`. They sort by creation time and are safe to show in URLs. Anything else in an id's place is refused with `VALIDATION_FAILED`.
- **Lists come one page at a time**, newest first, as `{ "data": [...], "nextCursor": "..." }`. Ask for the next page with `?cursor=<nextCursor>`, and set the page size with `?limit=` (default 20, at most 100). `nextCursor` is `null` on the last page.
- **Every error has the same shape**, whatever went wrong:

```json
{
  "error": {
    "code": "VALIDATION_FAILED",
    "message": "email: Please enter a valid email",
    "details": [{ "field": "email", "message": "Please enter a valid email" }],
    "requestId": "73474318-9b36-46ef-8876-aff44b369886"
  }
}
```

The frontend should act on `code`, which never changes, and can show `message` to people. `details` appears only when there is something to list. The codes are in [src/lib/http.ts](src/lib/http.ts), and the conventions are under "API design" in the technical plan.

The prototype's API (everything under `/interface`) and its tables were removed in milestone 4. Its code is still in the git history, before commit `43542bb`.

## Contributing

- Work on a branch, and merge it into `master` only after CI passes on it; don't commit to `master` directly. Pull requests are welcome but not required.
- Keep `npm run build` and `npm test` passing. CI checks both on every push, along with the type check and `npm audit`.
- Describe every new route in its routes file, next to the router, so it appears in the API docs.
- Schema changes go through `npm run db:migrate`, never hand-written SQL against a shared database.
- Never commit secrets: `.env`, API keys or database URLs.
