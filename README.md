# AI Recruiter API

Backend for AI Recruiter: a free job board for Nigeria, with a paid AI hiring tool for recruiters.

- **Job seekers** build a profile, search jobs and apply with one click, for free.
- **Hiring accounts** (companies, agencies and individuals hiring for personal needs) post jobs for free, run their hiring pipeline, schedule interviews and import CVs from anywhere.
- **AI screening** reads every resume, scores it against the job and explains the score. Recruiters pay a subscription for it, after a free trial.
- **Platform staff** verify companies, moderate jobs, merge duplicate accounts and handle reports and billing.

The AI ranks candidates and explains why. It never rejects anyone; a person makes every hiring decision.

## Project status

**The backend is being rebuilt.** The code in this repository is an early prototype that served the first version of the frontend, and that frontend is being replaced. The new backend follows the plan in `docs/`:

| Document | What it covers |
| --- | --- |
| [docs/SCOPE.md](docs/SCOPE.md) | What the product does: roles, business model, features, roadmap and open questions |
| [docs/TECHNICAL_PLAN.md](docs/TECHNICAL_PLAN.md) | How it's built: architecture, data model, every API endpoint, CV storage, AI screening, security and the build milestones |
| [docs/PROGRESS.md](docs/PROGRESS.md) | Which milestone and task are in progress, and notes for later |

Read both before changing code. When a decision changes, update those documents in the same pull request.

### Milestones

The build is split into 40 small milestones in 11 phases. Each milestone is one pull request. The full list, with what "done" means for each, is in the technical plan under "Milestones".

| Phase | Milestones | Status |
| --- | --- | --- |
| 1. Foundations: structure, `/v1` API, docs, CI, file storage, job queue | 1–7 | In progress: milestone 3 (milestones 1 and 2 done) |
| 2. Identity: accounts, passwords, email changes, two-step verification, staff | 8–13 | Planned |
| 3. Hiring accounts: companies, agencies, individuals, teams | 14–16 | Planned |
| 4. Jobs: posting, stages, lifecycle, public search | 17–20 | Planned |
| 5. Job seekers: profiles, resumes, applying | 21–22 | Planned |
| 6. Pipeline: candidates, CV import, notifications, data rights | 23–27 | Planned |
| 7. AI screening: credits, scoring, batch screening | 28–30 | Planned |
| 8. Interviews: scheduling, reminders, scorecards | 31–32 | Planned |
| 9. Billing: Paystack subscriptions | 33–34 | Planned |
| 10. Admin: staff tools, moderation, merges | 35–37 | Planned |
| 11. Launch: hardening and production deploy | 38–40 | Planned |

Already done: the database runs on Neon Postgres, with the app using the pooled connection and migrations using the direct one.

## Tech stack

| Area | Technology |
| --- | --- |
| Runtime | Node 22.12+, TypeScript, Express 5 |
| Database | PostgreSQL on [Neon](https://neon.com), Prisma 7 with the `pg` driver |
| Validation | Zod |
| Logging | pino: JSON lines by default, readable lines with `LOG_FORMAT=pretty` |
| Chosen, not built yet | pg-boss (job queue), Cloudflare R2 (file storage), Claude API (AI screening), Resend (email), Paystack (payments), Cloudflare Turnstile (CAPTCHA), Sentry (error tracking), Render (hosting) |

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
- **`JWT_SECRET`:** at least 32 random characters. The example file shows a command that generates one.
- **Logs:** the example file sets `LOG_FORMAT=pretty`, which prints short, readable lines. Leave it out on the server, where JSON lines are easier to search.

Never commit `.env`. It's already in `.gitignore`.

> Work against the shared Neon `dev` branch, never `production`: run `neon checkout dev`, which points `.env` at it. The `dev` branch never expires. Any other branch you create with `neon checkout <name> --create` expires after 7 days, which suits short experiments.

### 3. Create the tables and start

```bash
npx prisma generate      # builds the database client
npm run db:deploy        # applies migrations
npm run dev              # http://localhost:8080, restarts on changes
```

`GET /health` returns OK when the server and database are working.

### 4. Run the tests

The tests use their own database, `ai_recruiter_test`, on the Neon `dev` branch, and wipe it on every run. They refuse to run unless the database name ends in `_test`.

```bash
cp .env.test.example .env.test
```

Then fill in the two URLs in `.env.test` using the `neon cs` commands written in that file, and run `npm test`. Never commit `.env.test`: like `.env`, it holds a password and is in `.gitignore`. A full run takes about a minute and a half, because every query goes to Neon's servers in the US.

## Scripts

| Command | Does |
| --- | --- |
| `npm run dev` | Start the API and restart on file changes |
| `npm run build` | Empty `dist/`, generate the Prisma client and compile TypeScript into `dist/` |
| `npm start` | Run the compiled build |
| `npm run typecheck` | Type-check without building |
| `npm test` | Run the API tests against the test database in `.env.test` (see step 4) |
| `npm run db:migrate` | Create a migration after editing `prisma/schema.prisma`, then run `npx prisma generate` |
| `npm run db:deploy` | Apply migrations to the database in `.env` |
| `npm run db:studio` | Browse the database in Prisma Studio |

## Project structure

The code follows MVC, with one folder per layer:

```
src/
  app.ts, server.ts   Express setup and startup
  env.ts              environment validation
  routes/             which URL goes to which controller; index.ts holds the /v1 API
  controllers/        handle each request and send the JSON response
  services/           business rules (today: CV file-type check and text extraction)
  schemas/            request validation (Zod)
  middleware/         request logging, sign-in check, errors, rate limits, uploads
  lib/                shared helpers: database client, logger, error codes, password hashing
prisma/
  schema.prisma       the models: every table and relation
  migrations/
test/                 API tests
docs/                 product scope, technical plan, progress
neon.ts               Neon project configuration
```

Each feature has one file per layer, named after it. Jobs, for example, are `routes/jobs.routes.ts`, `controllers/jobs.controller.ts` and `schemas/jobs.schema.ts`.

A request travels: route → middleware → controller → service → database, and the controller sends back the result. In an API, the "view" of MVC is that JSON response; the screens are the separate frontend.

The other features in the plan (accounts, seekers, pipeline, ai, interviews, billing, notifications, admin) add their files as their milestones arrive, along with a `queue/` folder and a separate worker process for background jobs. See "Code structure" in the technical plan for the rules each layer follows.

## API basics

- **New endpoints live under `/v1`.** It is empty until the first features arrive in milestone 8, so every `/v1` path answers 404 for now. `GET /health` stays at the root for the host's checks.
- **Every response has an `X-Request-Id` header.** The same id appears on the request's log line, so one request can be traced from a bug report to the logs.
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

## Current prototype API

These endpoints exist today. They are removed in milestone 4 and replaced, milestone by milestone, by the `/v1` API in the technical plan, so don't build new features on them. Their errors already use the format above; their successful responses still use the old `{ status_code, status, ... }` wrapper.

All paths start with `/interface`, and signed-in requests send the sign-in token in the `Authorization` header.

| Method and path | Sign-in | Purpose |
| --- | --- | --- |
| `POST /auth/email/sign-up`, `/sign-in` | No | Returns a token valid for 7 days |
| `GET`, `POST /job` | Yes | List and create jobs |
| `GET`, `PUT`, `DELETE /job/:identifier` | Yes | Read, update and soft-delete a job |
| `POST /apply/:identifier/upload-resume` | No | Candidate applies (`resume` field; PDF, DOC or DOCX, 5 MB max) |
| `GET /apply` | Yes | List applications |
| `PUT /apply/:id` | Yes | Change `status`, and optionally `notes` |
| `GET /apply/:id/resume` | Yes | Download the original resume |
| `GET /role-matching/list` | Yes | Placeholder that always returns an empty list |

Known limits of the prototype, all addressed by the plan: resumes are stored inside the database, contact details are found by pattern matching instead of AI, and there's no password reset, email verification or role-based access.

## Contributing

- Work on a branch and open a pull request; don't commit to `master` directly.
- Keep `npm run build` and `npm test` passing.
- Schema changes go through `npm run db:migrate`, never hand-written SQL against a shared database.
- Never commit secrets: `.env`, API keys or database URLs.
