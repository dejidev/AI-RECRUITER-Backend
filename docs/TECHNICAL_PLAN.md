# AI Recruiter: technical plan

Version 1 · December 2026 · Builds the MVP from the product scope in [SCOPE.md](SCOPE.md) · Backend only

**Keep the stack, rebuild the structure. One API, one background worker, Postgres on Neon, CV files in object storage.**

The current backend (Express 5, TypeScript, Prisma 7, Postgres on Neon) is a sound base. What changes is everything around it: a modular layout, a versioned API, roles and permissions, a job queue for AI and email, file storage outside the database, and a credit system that controls AI spend. There's no production data yet, so the database starts from a fresh schema instead of migrating.

```
Clients:           Web app (new frontend) · Admin console (staff only)
Our services:      API (Express, /v1, OpenAPI) · Worker (queue jobs, schedules)
Storage:           Postgres on Neon (data, queue, search) · Neon Object Storage (CV files, logos)
Outside services:  Claude API · Email (Resend) · Paystack · Turnstile
```

## Stack and services

Everything new has a free tier big enough for development and the first users.

| Need | Choice | Why |
| --- | --- | --- |
| Language and server | Node 22, TypeScript, Express 5 (kept) | Already in place and tested. |
| Database | Postgres on Neon, Prisma 7 with the `pg` driver (kept) | Set up and verified. Use a Neon `dev` branch for development so the `production` branch stays clean. |
| Validation | Zod (kept) | The same schemas validate requests and generate the API docs. |
| Job queue | pg-boss | Runs on the Postgres we already have, so no Redis service to pay for or run. Handles retries, delays and schedules. |
| File storage | Neon Object Storage, through `aws4fetch` (a small S3 request signer) | Part of the Neon project we already use: no second provider or payment card, and buckets branch with the database. It speaks the S3 API with the standard `AWS_*` settings, so moving to Cloudflare R2 or AWS S3 is a settings change. |
| AI | Claude API, official `@anthropic-ai/sdk` | Structured output for reliable scores; Batch API for bulk imports at half price; prompt caching for repeated job descriptions. |
| Email | Resend, through its HTTP API (`fetch`, no package) | Free tier and a simple API. Sent by the worker; `EMAIL_DRIVER` picks `resend`, `log` (local work) or `memory` (tests). A notification layer, so SMS can be added later, comes with in-app notifications. |
| Payments | Paystack subscriptions and webhooks | Naira billing; also covers Ghana, Kenya and South Africa. |
| CAPTCHA | Cloudflare Turnstile | Free, and less annoying than image puzzles. |
| Two-step verification | Authenticator app codes (TOTP, RFC 6238) with Node's `crypto`, no package | Required for staff. The standard is short enough to write and test against its published examples. |
| API docs | OpenAPI generated from the Zod schemas | Docs never drift from the code; the frontend can generate its client from them. |
| Logs and errors | `pino` logs and Sentry (`@sentry/node`) | Structured logs, and alerts when something breaks. Sentry is off unless `SENTRY_DSN` is set, and is told to collect no personal data. |
| Hosting | Render: one web service and one background worker | Simple, and the old backend already ran there. Railway or Fly.io are alternatives. |

## Code structure

MVC: code is grouped by its job (routes, controllers, services, schemas), with one folder per layer. Decided on 26 December 2026; it replaced the one-folder-per-feature layout planned first.

```
src/
  app.ts            express setup, mounts every route under /v1
  server.ts         starts the API
  worker.ts         starts the queue worker
  env.ts            validated settings
  routes/           which URL goes to which controller, with its middleware
  controllers/      read the request, call services, send the JSON response
  services/         the business rules; no req or res
  schemas/          Zod schemas for requests and responses
  middleware/       auth, permissions, errors, rate limits, uploads
  queue/            background job handlers
  emails/           email templates, in plain text and HTML
  lib/              db client, http errors, logger, storage,
                    email, crypto, passwords, pagination
prisma/
  schema.prisma     the models: every table and relation
  migrations/
test/               API tests, AI fixtures
```

### How MVC maps to an API

- **Model:** the tables in `prisma/schema.prisma`. Prisma generates the code that reads and writes them, so there is no hand-written `models/` folder. Services do the queries.
- **View:** the JSON an endpoint sends back. Its shape is defined in `schemas/`. The screens people see are the separate frontend.
- **Controller:** one function per endpoint, in `controllers/`.

A request flows: route → middleware (sign-in, permissions, limits) → controller → service → Prisma → database. The result travels back the same way, and the controller sends it.

### One file per feature in each layer

Each feature has a file in each layer it needs, named after the feature: `routes/jobs.routes.ts`, `controllers/jobs.controller.ts`, `services/jobs.service.ts` and `schemas/jobs.schema.ts`. The features: auth, accounts (hiring accounts, members, invites), seekers, jobs, applications, pipeline (candidates, moves, notes, import), ai, interviews, billing, notifications, admin and documents (file upload and download).

### Rules for each layer

- **Routes** only connect a URL and its middleware to a controller. No logic. Each routes file also describes its paths for the API docs, next to the router, using the shared pieces in `lib/openapi.ts`; `routes/docs.routes.ts` gathers them into one OpenAPI document.
- **Controllers** validate the request with a schema, call one or more services and send the response. They don't query the database.
- **Services** hold the actual rules, such as who can move a candidate or when a job closes. They never see `req` or `res`, so queue handlers can call them too. A broken rule throws an `HttpError`.
- **Schemas** are Zod schemas for request bodies and response shapes, also used to generate the OpenAPI docs.
- **Queue handlers** call services, never controllers.

### What came from the prototype

The prototype API and its tables were removed in milestone 4.

- **Kept:** the Express setup with helmet and CORS, env validation, the error handler and `HttpError`, the rate limit helper, scrypt password hashing (`lib/password.ts`), CV text extraction and the real file-type check (`services/resume.service.ts`), the upload limits (`middleware/upload.ts`), the Prisma and Neon setup, and the test approach.
- **Kept as a fallback:** the pattern matching for name, email and phone, for accounts that don't use AI.
- **Dropped:** the `/interface` prefix, the old response wrapper, the `role-matching` placeholder, numeric ids paired with string identifiers, CV files in the database, and the fixed four statuses.

## Authentication and permissions

### Sessions

- **Access token:** a JWT valid for 15 minutes, sent as `Authorization: Bearer`. It holds the user id, the session id and whether the user is staff. Every signed-in request also checks, in one query, that its session still exists and the account is active, so signing out or suspending an account works at once (`middleware/auth.ts`).
- **Refresh token:** valid for 30 days from the last refresh, in an `httpOnly`, `Secure`, `SameSite=Strict` cookie that browsers send only to `POST /v1/auth/refresh`. Each use replaces it with a new one; reusing an old one ends every session for that user, because it means the token was copied. The token is computed from the session id, a counter that goes up at each refresh, the session's random secret and a key derived from `JWT_SECRET` (`lib/tokens.ts`), so the database holds nothing that works as a token, yet the server recognises any old one, however old. Within 10 seconds of a refresh the previous token gets the same new token back, so two tabs refreshing at once aren't taken for theft.
- **Sign-up doesn't sign in.** It gives the same answer for a new or a used address (see the rules below), so it can't return tokens; the app calls sign-in next.
- **One site for the frontend and the API.** In production they need to share a site, such as `app.` and `api.` on one domain: browsers block cookies between unrelated sites, and the refresh cookie would never arrive.
- **Sessions table:** users can see and sign out their devices, and staff can end any user's sessions.
- **Email links** (verification, password reset, email changes): single-use random tokens (32 bytes), stored as SHA-256 hashes in `EmailToken` with the account's address when they were made, expiring in 1 hour to 7 days (verification: 24 hours). Email changes also store the address to change to (or, for an undo, to put back) in `newEmail`. A newer link doesn't cancel older ones, so a retried send can't break a link already delivered; using one deletes the user's others for the same purpose. A link only works while the account still has the address it went to. Links open frontend pages (`/verify-email?token=...`), which send the token to the API, so opening a link changes nothing by itself and email scanners can't use links up.
- **Invitation links** are `<invitation id>.<HMAC of the id>` under a server key (`lib/tokens.ts`), so nothing usable is stored and every email for one invitation carries the same link. It works while the invitation is pending, for 7 days from the last send, and only for an account with the invited address.
- **Secrets the server reads back**, such as authenticator secrets, are encrypted with AES-256-GCM under `ENCRYPTION_KEY`, a setting of its own (`lib/encryption.ts`). Each value is tied to what it is and whose it is, so a value copied to another row won't decrypt, and carries a version for a future key change. Recovery codes, which only need checking, are stored as HMACs under a key derived from it.
- **Staff:** separate accounts (`kind` = `staff`, with a `StaffProfile` holding the role), authenticator code required at every sign-in, sessions limited to 12 hours from signing in, which refreshing doesn't extend. A new staff member's first sign-in needs only the password, and that session can't use `/admin` (`TWO_STEP_REQUIRED`) until two-step is on; staff can't turn it off. The first super admin comes from a script, `npm run staff:super-admin`; super admins make the other staff.

### Three permission checks

1. **Staff permissions.** Each staff role is a list of permission names such as `jobs.moderate`, `accounts.merge` or `billing.refund`, kept in code (`lib/permissions.ts`); a name the code no longer has grants nothing. Routes declare what they need: `requireStaff("accounts.merge")`, which reads the role at every request, so a change works at once. Super admin has every permission, and only super admins manage staff.
2. **Hiring account roles.** Hiring routes sit under `/v1/accounts/:accountId/`. Middleware loads the member's role and checks it against a permission map in code (`lib/account-permissions.ts`; Owner > Admin > Lead hiring manager > Team member). Members manage only members ranked below them and give only roles below their own; a lead manages only their own team members. The membership is read at every request, so a removed member loses access at once.
3. **Job access.** Owners and admins see and edit every job. Others see the jobs they lead and the jobs whose team they're on (team members and other lead hiring managers), and edit only the jobs they lead. The checks live in the jobs service (`findJob` to see, `findEditableJob` to edit), and everything under a job, such as stages, questions, the team and later its candidates, goes through them.

Job seeker routes only need a signed-in user with a seeker profile, and only ever touch that user's own data.

### Account security rules

| Area | Rule |
| --- | --- |
| Passwords | At least 10 characters, at most 128. No forced mix of symbols and digits (current guidance favours length). Common and breached passwords are refused, checked with the Have I Been Pwned range API, which only ever receives the first 5 characters of a hash; if it can't be reached within 3 seconds, the password is allowed and the miss is logged. A password containing the part of the email before the @ (4 characters or more) is refused too. The same rules apply at sign-up, reset and change. |
| Forgot password | Needs the CAPTCHA. Always answers "If an account uses this email address, a link is on its way", whether or not it exists, and takes as long either way. At most one email a minute per account. The link works once and expires after 1 hour; a new password that breaks a rule doesn't use it up. Resetting signs out every device, confirms the address (the link proves the person reads it), ends a sign-in lock on it, and sends a confirmation email. |
| Change password | Needs the current password; a wrong one is a `400` on that field, not a `401`, so the app doesn't take it for an ended session. The new one must differ from it. Signs out every other device and sends a confirmation email. |
| Change email | Needs the current password. A link goes to the new address and works for 24 hours; the address changes only when it's opened, counts as confirmed, and everyone stays signed in. If the new address already has an account, its owner gets a notice instead (at most once an hour) and the answer is the same, so nobody can test which emails are registered. At most one email a minute per account. If the old address was confirmed, it gets a notice naming the new one, with a link to undo the change for 7 days; undoing puts it back, signs out every device and sends a confirmation telling the owner to set a new password. An unconfirmed old address gets nothing: it may be someone else's (a typo at sign-up), and an undo link would hand them the account. |
| Sign-up with a used email | Gives the same answer as a new sign-up, and emails the owner of that address instead (at most once an hour), so nobody can test which emails are registered. Never a verification link: confirming an account someone else made with your address would hand it to them. |
| CAPTCHA | Cloudflare Turnstile on sign-up and forgot-password, the forms open to anyone. If Cloudflare can't be reached the request is refused (`503`): the CAPTCHA is there to stop abuse. |
| Email verification | A link is emailed after sign-up; a new one can be asked for once a minute. Required before posting a job or applying, each checked when it's built; signing in works before. |
| Failed sign-ins | Counted per email address and per IP address. An email gets 5 failures free, then each try waits longer (1, 2, 4, 8, 16 seconds), and the 10th locks it for 15 minutes and emails the owner. An IP address gets 20 free and is locked at 50, as many people share one mobile network address; waits there stop growing at a minute. Unknown emails are counted the same way, so a lock reveals nothing. Tries are refused (`429` with `Retry-After`) before the password is checked. A count starts again after 15 minutes without a failure; signing in or resetting the password clears the email's. |
| Two-step verification | Required for staff, optional for everyone else and recommended for hiring account owners. Authenticator app codes: 6 digits every 30 seconds, one step either side accepted, and each code works once. Turning it on needs the password (so a stolen session can't turn it on and lock the owner out) and a code, and gives 10 single-use recovery codes, shown once. With it on, a right password answers with a challenge that lasts 5 minutes and allows 5 wrong codes; a code or a recovery code finishes the sign-in. Wrong codes count as failed sign-ins, and the count clears only when a sign-in finishes. New recovery codes need a code and replace the old ones. Turning it off needs the password and a code or a recovery code; staff can't. |
| Security emails | Sent for a password change or reset, a sign-in lock, an email change (and its undo), two-step turned on or off, new recovery codes, a recovery code used to sign in (with how many are left), and a sign-in from a new device. A browser is recognised by a random `device_id` cookie set at sign-in (`httpOnly`, sent only to sign-in, kept a year), whose hash is kept per account; an account's first device isn't announced. The new-device email names the device, IP address and time (West Africa Time). None of these can be turned off. |
| Audit log | Every staff action is recorded in the same transaction as the change: who, what, to which record, why and from which IP address. Actions that change someone's account need a reason. The database refuses to change or delete entries, and they outlive the accounts they name. Super admins read it. |
| Sessions | Users can see their signed-in devices (described as, say, "Chrome on Windows", with the IP address, when each signed in and when it was last used) and sign any of them out. "Sign out everywhere" ends all of them, this one included. |
| Notification settings | Per topic, for email: application updates, new applicants and interview reminders (on by default) and product news (off until chosen, as marketing needs consent). Security emails aren't a topic. |
| Deleting an account | Needs the password. A 14-day grace period allows cancelling, then all personal data and files are deleted. Blocked while the user is the only owner of a hiring account: ownership must be transferred or the account closed first. |

## Data model

About 40 tables in eight groups, each added by the milestone that needs it. Every id is a UUIDv7: one id per record, sortable by creation time, and safe to show in URLs. The database creates it (Postgres 18's `uuidv7()`), so rows inserted outside Prisma get one too. Timestamps are stored as `timestamptz` in UTC. The template every table starts from is at the bottom of `prisma/schema.prisma`.

| Group | Tables | Key points |
| --- | --- | --- |
| Identity | User, Session, EmailToken, KnownDevice, SignInThrottle, SignInChallenge, RecoveryCode, NotificationSettings, StaffProfile, StaffRole, AuditLog | One User per email. `kind` is member or staff. Status: active, suspended, banned. Users hold their encrypted authenticator secret; staff profiles hold the role. AuditLog records every staff action and other sensitive changes. |
| Job seekers | SeekerProfile, SeekerResume, SavedJob | Experience, education and preferences are JSON validated by Zod, which matches the AI's parsed output. Skills are a text array for filtering. Visibility setting for later profile search. |
| Files | Document | One row per stored file: storage key, SHA-256 hash, size, type, original name, extracted text, processing status, and a `deleteAfter` date. Used by seeker resumes, imported CVs and logos. Details under CV storage. |
| Hiring accounts | HiringAccount, Membership, Invitation, DomainVerification, JoinRequest, AgencyClient, AccountMerge | Kind: company, agency or individual. Verification: unverified, domain or admin, with `verifiedAt`. `pipelineTemplate` holds the stages new jobs start with (null means the defaults). `mergedIntoId` points a merged duplicate at the account that absorbed it. Membership holds the role and, for team members, the lead hiring manager they report to (a trigger keeps it a lead in the same account). Invitation holds the address, role, sender, status and send count; answered ones stay as history. DomainVerification holds each code's address, domain and wrong tries (the code itself is computed). JoinRequest holds the person, their message, the status, the role given and who answered (one pending per person and account). AgencyClient holds a name (unique in any case within the agency), website, industry, description and whether it's confidential. |
| Jobs | Job, JobLocation, ScreeningQuestion, JobStage, JobTeamMember, Category, Skill, Location | A job belongs to a hiring account and has a lead (a lead hiring manager, an admin or the owner there; a trigger checks) and, for an agency, one of its clients. Everything but the title is optional in a draft. Must-have and nice-to-have requirements, responsibilities, skills, certifications, languages and benefits are text arrays, checked in the database (trimmed, short, at most so many; tags unique in any case). Pay is in whole units of an ISO 4217 currency, naira by default. Apply mode: on-platform, external (an `https` link) or private. Up to 10 locations through JobLocation. A generated search column with a GIN index gives full-text search (milestone 20). Each job has its own stages (JobStage), copied from the account's pipeline template when it's made: a name unique in any case, a position and a type that never changes, and for interview stages a scheduling mode; a deferred trigger checks the whole pipeline at the end of each transaction (applied first, hired, rejected and withdrawn last, 4 to 20 with no gaps). Up to 10 screening questions (yes/no, single or multiple choice, short text), each required or optional, with an optional dealbreaker listing the answers that pass. JobTeamMember puts team members and other lead hiring managers on a job, up to 50: they see it but don't edit it. Category, Location and Skill are filled by a migration with readable ids: category slugs (`domestic-work`), Nigeria's 37 states by ISO 3166-2 code (`NG-LA`) with their main cities and areas (`NG-LA-ikeja`), keyed by country code so adding a country is adding rows, and skill names to suggest. |
| Candidates | Candidate, Application, StageChange, Note, Rating, AiScreening | A Candidate belongs to one hiring account, as in the prototype, so one account can never change what another sees. It links to a seeker's User when there is one, or comes from an import. Applications hold the current stage, screening answers, cover letter and consent time. StageChange is the full history. AiScreening stores every AI result with the model and prompt version used. |
| Interviews | Interview, InterviewSlot, InterviewParticipant, Scorecard | Mode: fixed time or pick a slot (availability links in V2). Times are stored in UTC with the time zone, West Africa Time by default. |
| Billing and platform | Plan, Subscription, CreditLedger, TrialClaim, PaymentEvent, Notification, Report, ModerationAction | Credits are a ledger: every grant and use is a row, and the balance is their sum. TrialClaim stops repeat trials. PaymentEvent stores each Paystack event id once, so a repeated webhook is ignored. |

> What a job seeker sees is worked out from the stage type, not stored: screening and shortlist stages show "In review", interview stages show "Interviewing", and so on. Recruiters can rename stages without confusing candidates.

## API design

### Conventions

- Every path starts with `/v1`; a breaking change becomes `/v2`.
- Successful responses return the resource itself. Lists return `{ data, nextCursor }` with cursor pagination, which stays fast on large tables: `?limit=` (default 20, at most 100) and `?cursor=` (the previous page's `nextCursor`), newest first. The helpers are in `src/lib/pagination.ts`.
- Ids in URLs and bodies must be UUIDv7s; anything else is refused with `VALIDATION_FAILED` before a query runs (`src/schemas/common.schema.ts`).
- Errors return `{ error: { code, message, details, requestId } }`. The `code` is stable, such as `NOT_FOUND`, `VALIDATION_FAILED` or `JOB_CLOSED`, so the frontend never has to read messages. `details` lists the invalid fields when there are any. `requestId` matches the response's `X-Request-Id` header, so a user can quote it when reporting a problem. The codes are listed in `src/lib/http.ts` (built in milestone 3).
- Uploads go straight to the API (5 MB limit), which validates them before storing.
- Paystack webhooks verify the signature header before anything else.
- Docs served at `/v1/docs/` (Swagger UI, from our own server), and the raw spec at `/v1/openapi.json` (OpenAPI 3.1, built with `zod-openapi`). Tests check real responses against the documented schemas, so the docs can't quietly drift from the code.
- A record in another hiring account answers 404, not 403, so ids can't be used to probe what exists.
- Checkout and CV import accept an `Idempotency-Key` header, so a retried request never charges or imports twice.
- Status codes: 400 invalid input, 401 not signed in, 403 not allowed, 404 not found, 409 conflict (such as a duplicate application), 413 file too large, 429 too many requests.

### Route groups

| Path | For |
| --- | --- |
| `/v1/auth/*` | Sign-up, sign-in, refresh, sign-out, verify, reset, 2FA |
| `/v1/me` | The signed-in user, their memberships, sessions, data export, account deletion |
| `/v1/jobs` | Public search and job pages |
| `/v1/seeker/*` | Profile, resumes, applications, saved jobs |
| `/v1/accounts` | Create a hiring account, ask to join one |
| `/v1/accounts/:id/*` | Members, jobs, candidates, pipeline, imports, interviews, billing, analytics |
| `/v1/admin/*` | Staff-only tools |
| `/v1/webhooks/paystack` | Payment events |

## Endpoint reference

Every MVP endpoint, with V2 ones marked. Paths are under `/v1`. Paths written `…/x` are under `/accounts/:id/`.

**Who can call it:** Public (no sign-in) · Signed in (any member) · Seeker (has a seeker profile) · Team (any role in the hiring account, limited to assigned jobs) · Lead (lead hiring manager and above) · Admin (account admin and above) · Owner · Staff (with the named permission).

### Auth

| Endpoint | Who | Does |
| --- | --- | --- |
| `POST /auth/sign-up` | Public | Create an account (name, email, password, CAPTCHA) and send a verification email |
| `POST /auth/sign-in` | Public | Check email and password. Returns tokens, or a two-step challenge if the user has it on |
| `POST /auth/sign-in/two-step` | Public | Finish sign-in with an authenticator code or a recovery code |
| `POST /auth/refresh` | Cookie | Swap the refresh token for a new one and a new access token |
| `POST /auth/sign-out` | Signed in | End this session |
| `POST /auth/sign-out-everywhere` | Signed in | End every session |
| `POST /auth/verify-email` | Public | Confirm an email address with the emailed token |
| `POST /auth/verify-email/resend` | Signed in | Send a new verification email (rate limited) |
| `POST /auth/forgot-password` | Public | Email a reset link if the account exists. Same answer either way |
| `POST /auth/reset-password` | Public | Set a new password with the reset token. Signs out every device |
| `GET /auth/oauth/:provider`, `/callback` | Public | V2: sign in with Google or LinkedIn |

### My account

| Endpoint | Who | Does |
| --- | --- | --- |
| `GET /me` | Signed in | The user and their seeker profile status (their hiring accounts are at `GET /accounts`, so sign-in doesn't pay for that query) |
| `PATCH /me` | Signed in | Update name and phone number |
| `POST /me/change-password` | Signed in | Change password with the current one. Signs out other devices |
| `POST /me/change-email` | Signed in | Start an email change with the password; sends a link to the new address |
| `POST /me/change-email/confirm` | Public | Confirm the new address with its token |
| `POST /me/change-email/undo` | Public | Undo a change from the link sent to the old address |
| `GET /me/sessions` | Signed in | List signed-in devices |
| `DELETE /me/sessions/:sessionId` | Signed in | Sign out one device |
| `GET /me/two-step` | Signed in | Whether two-step is on, since when, and how many recovery codes are left |
| `POST /me/two-step/setup` | Signed in | Start setup: returns the secret and QR code data |
| `POST /me/two-step/enable` | Signed in | Confirm with the password and a code; returns 10 recovery codes once |
| `POST /me/two-step/disable` | Signed in | Turn off with the password and a code or a recovery code (not allowed for staff) |
| `POST /me/two-step/recovery-codes` | Signed in | Replace the recovery codes; needs a code |
| `GET /me/notifications` | Signed in | In-app notifications, newest first |
| `POST /me/notifications/read` | Signed in | Mark some or all as read |
| `GET`, `PATCH /me/notification-settings` | Signed in | Choose which emails to receive, by topic (security emails can't be turned off) |
| `POST /me/data-export` | Signed in | Request a copy of all personal data; a download link is emailed when ready |
| `DELETE /me` | Signed in | Delete the account with the password, after a 14-day grace period |
| `POST /me/cancel-deletion` | Signed in | Cancel a pending deletion |

### Public job board

| Endpoint | Who | Does |
| --- | --- | --- |
| `GET /jobs` | Public | Search published jobs: keywords, location, remote, type, level, salary, date posted, verified only |
| `GET /jobs/:jobId` | Public | Job page, including its screening questions and how to apply |
| `POST /jobs/:jobId/report` | Signed in | Report a job as a scam or inappropriate |
| `GET /employers/:slug` | Public | Hiring account's public page with open jobs (individuals show first name and area only) |
| `GET /meta/categories`, `/locations`, `/skills` | Public | Lists for forms and filters: categories ("Other" last), states with their cities, and skill names to suggest. Cached for an hour |
| `GET /plans` | Public | Subscription plans and prices |

### Job seekers

| Endpoint | Who | Does |
| --- | --- | --- |
| `POST`, `GET`, `PATCH /seeker/profile` | Signed in | Create, read and update the seeker profile |
| `GET`, `POST /seeker/resumes` | Seeker | List resumes; upload one |
| `PATCH`, `DELETE /seeker/resumes/:id` | Seeker | Rename or set as default; delete (kept on past applications until they're deleted) |
| `GET /seeker/resumes/:id/download` | Seeker | Short-lived download link |
| `POST /jobs/:jobId/apply` | Seeker | Apply with a resume, or with the profile if the job allows it; answers, cover letter, consent |
| `GET /seeker/applications` | Seeker | My applications with their simplified status |
| `GET /seeker/applications/:id` | Seeker | One application, with its interviews |
| `POST /seeker/applications/:id/withdraw` | Seeker | Withdraw an application |
| `GET /seeker/saved-jobs` | Seeker | Saved jobs |
| `PUT`, `DELETE /seeker/saved-jobs/:jobId` | Seeker | Save or unsave a job |
| `GET /seeker/interviews` | Seeker | Upcoming and past interviews |
| `POST /seeker/interviews/:id/confirm` | Seeker | Accept a fixed-time interview |
| `POST /seeker/interviews/:id/choose-slot` | Seeker | Pick one of the offered times |
| `POST /seeker/interviews/:id/request-change` | Seeker | Ask for a different time, with a message |
| `/seeker/job-alerts` | Seeker | V2: create, list, edit and delete email alerts |
| `POST /seeker/match-checks` | Seeker | V2: paid "How well do I match?" analysis for a job |

### Hiring accounts and team

| Endpoint | Who | Does |
| --- | --- | --- |
| `POST /accounts` | Signed in | Create a company, agency or individual account; the creator becomes Owner. At most 5 owned; staff can't |
| `GET /accounts` | Signed in | The hiring accounts the user is in, with their role in each |
| `GET /accounts/lookup` | Signed in | Find an active company or agency by part of its name, its website or a work email address, to ask to join instead of creating a duplicate. Accounts at that domain come first, verified ones first; at most 10; only what a job listing shows. Individuals never appear |
| `POST /accounts/:id/join-requests` | Signed in | Ask to join an active company or agency, with a message; needs a confirmed email. A confirmed email at a verified account's domain joins at once as a team member (the owner and admins are told); otherwise they're emailed to answer. One pending request per account, 10 in all; 7 days after a rejection to ask again |
| `GET /join-requests`, `DELETE /join-requests/:reqId` | Signed in | Your own requests; withdraw a pending one |
| `GET`, `PATCH /accounts/:id` | Team / Admin | Read; update the profile |
| `PUT`, `DELETE …/logo` | Admin | Upload (PNG, JPEG or WebP, up to 2 MB; companies and agencies) or remove the logo |
| `GET …/logo` | Public | Redirect to a 5-minute link to the logo, so pages can use a stable address (`logoUrl`) in `<img>` |
| `POST …/domain-verification` | Admin | Send a 6-digit code to an address at exactly the account's domain (30 minutes, 5 tries, one a minute, 5 a day); the caller's own confirmed address there verifies at once. A new domain ends domain verification |
| `POST …/domain-verification/confirm` | Admin | Confirm the code; account becomes domain-verified |
| `POST …/verification-request` | Owner | Ask staff for admin verification, with supporting details |
| `GET …/members` | Team | List members, their roles and each team member's lead |
| `PATCH …/members/:memberId` | Admin / Lead | Change a role (to one below your own), or which lead a team member reports to. Leads manage only their own team members, so they can only hand one to another lead. Pending invitations the member could no longer send are cancelled. A lead made a team member passes their jobs to whoever changed the role |
| `DELETE …/members/:memberId` | Admin / Lead | Remove a member ranked below you (leads: their own team members); their pending invitations go too. Their jobs pass to the remover |
| `POST …/leave` | Team | Leave the account (owners must transfer first). A lead's jobs pass to the owner |
| `POST …/transfer-ownership` | Owner | Make another member Owner; needs the password. The old owner becomes an admin; both are emailed. Nobody owns more than 5 accounts |
| `GET`, `POST …/invitations` | Admin / Lead | List and send invitations to roles below your own; leads invite team members to their own team and see only their own invitations. Needs a confirmed email; at most 50 pending and 100 a day per account; individuals' accounts have no team |
| `DELETE …/invitations/:invId`, `POST …/resend` | Admin / Lead | Cancel, or resend the same link with 7 more days (at most 4 emails, 10 minutes apart) |
| `GET /invitations/:token` | Public | See who invited you and to which account; `410` once it's answered, cancelled or expired |
| `POST /invitations/:token/accept`, `/decline` | Signed in | Answer an invitation, signed in with the invited address (sign up first if needed); accepting confirms the address. Staff can't join |
| `GET …/join-requests`; `POST …/:reqId/approve`, `/reject` | Admin | Review join requests: approving gives a role below your own (team member by default, perhaps with a lead) and closes the person's pending invitations there; either way they're emailed |
| `GET`, `POST`, `PATCH`, `DELETE …/clients` | Team / Lead | Agency clients: every member lists them, leads and above manage them. Agencies only; at most 500; names unique in any case; each shown by name or as confidential. A client that jobs name can't be deleted |
| `GET`, `PUT`, `DELETE …/pipeline-template` | Team / Admin | The stages new jobs start with: AI Recruiter's defaults until the owner or an admin sets others (`DELETE` goes back). One `applied` stage first; `hired`, `rejected` and `withdrawn` last, once each; at most 20, names unique |
| `DELETE /accounts/:id` | Owner | Close the account: closes its jobs and cancels the subscription; needs the password |

### Jobs (hiring side)

| Endpoint | Who | Does |
| --- | --- | --- |
| `GET …/jobs` | Team | Jobs the caller can see, newest first, filtered by status, lead and client: every job for the owner and admins, and for others the jobs they lead or whose team they're on. Each says whether the caller may edit it (`canEdit`). Applicant counts come with applications |
| `POST …/jobs` | Lead | Create a draft; only the title is required. Led by the caller, or by a lead hiring manager the owner or an admin names |
| `GET`, `PATCH …/jobs/:jobId` | Team / Lead | Read; edit the fields sent (some fields lock once applications arrive, such as apply mode). The owner and admins can hand a job to a lead hiring manager or themselves |
| `DELETE …/jobs/:jobId` | Lead | Delete a draft (published jobs are closed instead) |
| `POST …/jobs/:jobId/publish` | Lead | Publish, or send to review for unverified accounts, individuals, domestic work and jobs the scam check flags |
| `POST …/withdraw` | Lead | Take a job out of review, back to draft |
| `POST …/pause`, `/resume` | Lead | Stop and restart taking applications |
| `POST …/close` | Lead | Close as filled or cancelled; telling open candidates comes once there are applications |
| `POST …/duplicate` | Lead | Copy into a new draft, for reposting |
| `GET`, `PUT …/questions` | Team / Lead | List; replace the screening questions (questions sent with an id keep it) |
| `GET`, `POST …/stages` | Team / Lead | List; add a stage |
| `PATCH`, `DELETE …/stages/:stageId` | Lead | Rename or change scheduling mode; delete any but the four fixed stages (from milestone 23, candidates in it move to a chosen stage) |
| `PUT …/stages/order` | Lead | Reorder stages |
| `GET`, `PUT …/team` | Team / Lead | Who works on the job without leading it: they see it but don't edit it |
| `GET …/jobs/:jobId/analytics` | Team | Funnel, conversion, time in stage, sources, score spread |
| `GET …/analytics` | Admin | The same across all jobs |
| `POST …/ai/job-description` | Lead | V2: draft a description from bullet points |

### Candidates and pipeline

| Endpoint | Who | Does |
| --- | --- | --- |
| `GET …/jobs/:jobId/applications` | Team | Applicants, filtered by stage, score, skills, experience, tags and text; sorted by score or date |
| `GET …/applications/:appId` | Team | Full detail: profile, AI screening, answers, history, notes, ratings, interviews |
| `POST …/applications/:appId/move` | Team | Move to another stage, with an optional note |
| `POST …/applications/:appId/reject` | Lead | Reject with a reason, optionally emailing the candidate |
| `POST …/applications/bulk` | Lead | Move, reject or tag many at once |
| `GET`, `POST …/applications/:appId/notes` | Team | Read and add notes |
| `PATCH`, `DELETE …/notes/:noteId` | Author | Edit or delete your own note |
| `PUT …/applications/:appId/rating` | Team | Set your star rating |
| `PUT …/applications/:appId/tags` | Team | Set tags |
| `GET …/applications/:appId/resume` | Team | Short-lived download link |
| `POST …/applications/:appId/screen` | Lead | Screen or re-screen with AI (uses a credit) |
| `GET …/candidates` | Admin | Search everyone who has applied to or been imported into the account |
| `GET`, `PATCH`, `DELETE …/candidates/:candId` | Admin | View; correct contact details; delete all their data |
| `POST …/jobs/:jobId/imports` | Lead | Upload many CVs or a zip into a job, choosing whether to screen with AI |
| `GET …/imports/:importId` | Lead | Progress and the result for each file |
| `POST /candidate-opt-out/:token` | Public | An imported candidate removes themselves from that hiring account |

### Interviews

| Endpoint | Who | Does |
| --- | --- | --- |
| `POST …/applications/:appId/interviews` | Lead | Schedule: fixed time or offered slots, length, time zone, venue or link, interviewers |
| `GET …/interviews` | Team | Calendar view by date range, all or mine |
| `GET`, `PATCH …/interviews/:id` | Team / Lead | Read; reschedule or change details (everyone is notified) |
| `POST …/interviews/:id/cancel` | Lead | Cancel with a message |
| `POST …/interviews/:id/complete`, `/no-show` | Team | Record what happened |
| `GET …/interviews/:id/scorecards` | Team | All scorecards (hidden until you submit yours, so they don't sway you) |
| `PUT …/interviews/:id/scorecards/mine` | Interviewer | Submit or edit your scorecard |
| `GET`, `PUT /me/availability` | Signed in | V2: weekly availability for booking links |

### Billing

| Endpoint | Who | Does |
| --- | --- | --- |
| `GET …/billing` | Owner | Plan, status, credit balance, renewal date |
| `GET …/credits` | Admin | Credit history: grants and screenings |
| `POST …/billing/checkout` | Owner | Start a Paystack checkout for a plan; returns its link |
| `POST …/billing/change-plan` | Owner | Upgrade or downgrade from the next renewal |
| `POST …/billing/cancel` | Owner | Cancel at the end of the period |
| `POST …/billing/card` | Owner | Paystack link to update the card |
| `GET …/billing/payments` | Owner | Past payments and receipts |
| `POST /webhooks/paystack` | Paystack | Payment events, verified by signature |

### Admin

| Endpoint | Who | Does |
| --- | --- | --- |
| `GET /admin/me` | Staff | Your role and permissions, so the admin console shows only the tools you may use |
| `GET /admin/stats` | Staff | Dashboard numbers and growth |
| `GET /admin/users`, `/:id` | Staff: users.read | Search and view users |
| `POST /admin/users/:id/suspend`, `/ban`, `/reactivate` | Staff: users.manage | Change status, with a reason |
| `POST /admin/users/:id/sign-out-everywhere` | Staff: users.manage | End all their sessions |
| `POST /admin/users/:id/send-password-reset` | Staff: users.support | Email them a reset link (staff never set passwords) |
| `POST /admin/users/:id/reset-two-step` | Staff: users.manage | Turn off two-step for a locked-out user, after checking identity, with a reason; signs them out everywhere and emails them. A staff member's needs a super admin |
| `GET /admin/accounts`, `/:id` | Staff: accounts.read | Search and view hiring accounts, with likely duplicates |
| `POST /admin/accounts/:id/verify`, `/unverify` | Staff: accounts.verify | Set admin verification |
| `POST /admin/accounts/:id/block`, `/suspend`, `/reactivate` | Staff: accounts.manage | Change status, with a reason |
| `POST /admin/accounts/:id/merge` | Staff: accounts.merge | Merge into another account: jobs, members, candidates, credits |
| `POST /admin/accounts/:id/mark-distinct` | Staff: accounts.merge | Mark two accounts as different companies so they stop showing as duplicates |
| `POST /admin/accounts/:id/transfer-ownership` | Staff: accounts.manage | Change the owner |
| `POST /admin/accounts/:id/credits` | Staff: billing.manage | Add or remove credits, with a reason |
| `GET /admin/verification-requests`; `POST …/approve`, `/reject` | Staff: accounts.verify | Review verification requests |
| `GET /admin/jobs/review-queue`, `/admin/jobs/:id`; `POST /admin/jobs/:id/approve`, `/reject` (milestone 19); `/take-down` (milestone 37) | Staff: jobs.moderate | Review queue and removals; the poster sees the reason on the job, and is emailed it from milestone 37 |
| `GET /admin/reports`; `POST /admin/reports/:id/resolve` | Staff: reports.handle | Handle user reports |
| `GET`, `POST /admin/staff` | Super admin | List and invite staff |
| `PATCH /admin/staff/:id`; `POST …/deactivate` | Super admin | Change role; remove access |
| `GET`, `POST`, `PATCH`, `DELETE /admin/roles`; `GET /admin/permissions` | Super admin | Manage staff roles |
| `GET /admin/subscriptions`, `/payments` | Staff: billing.read | Billing overview |
| `POST /admin/payments/:id/refund` | Staff: billing.refund | Refund through Paystack |
| `GET /admin/ai-usage` | Staff: billing.read | AI spend overall and per account |
| `GET`, `PATCH /admin/settings` | Super admin | Trial size, AI budget, scam phrases, retention period |
| `/admin/categories`, `/skills`, `/locations` | Staff: content.manage | Manage the lists used in forms |
| `GET /admin/audit-log` | Super admin | Every staff action, newest first, by who, action or record |

### System

| Endpoint | Who | Does |
| --- | --- | --- |
| `GET /health` | Public | Server and database check, for the host |
| `GET /v1/docs`, `/v1/openapi.json` | Public | API documentation |

## CV storage

Files go in object storage, and the database keeps only small records about them. Storage stays small: about 3 GB for 10,000 CVs.

**Upload flow:** receive file (5 MB max) → check real file type → hash with SHA-256 → reuse if the same file is already stored → save to object storage → create Document row → queue text extraction → queue AI screening, if enabled.

### Rules

- **Private bucket.** Nothing is public: even logos, which anyone may see, are reached through `GET /accounts/:id/logo`, which redirects to a signed link. Keys are random, such as `docs/2026/12/<uuid>.pdf`, and never contain names.
- **Downloads** use signed links that expire after 5 minutes and force a download instead of opening in the browser. The API checks permission before creating a link.
- **Store once.** A seeker's saved resume is used for every application, not copied. Within one seeker or one hiring account, a file with the same hash is stored once.
- **Database records stay small:** the key, hash, size and type, plus the extracted text and AI results (about 5–20 KB), which search and scoring use.

### Deleting what's no longer needed

- When a job closes, files of candidates who weren't hired get a `deleteAfter` date 6 months later.
- Deleting a seeker account deletes their files and profile at once.
- Imported candidates who opt out are deleted from that hiring account.
- A daily worker task deletes due files from storage and clears their rows.
- A weekly task deletes stored files that have no Document row: an upload is saved before its row, so one can be left behind if the server stops in between.
- This also meets the Nigeria Data Protection Act's rule against keeping personal data longer than needed.

> Virus scanning: files are checked by type, size and parse in the worker, and are never shown inline in the browser. Full antivirus scanning (ClamAV in the worker) is added before launch, because it needs about 1 GB of memory and a paid worker instance.

## AI screening

Runs in the worker, never during a request. Each screening uses one credit, and a failed screening refunds it.

**Screening flow:** application received → text extracted → credit reserved → Claude parses and scores → result checked against schema → AiScreening saved → candidate ranked.

### How it calls Claude

- **Model:** Claude Opus 5.5 by default, set in one setting. Cheaper models are tested on the same real resumes before any switch.
- **Structured output:** the response must match a Zod schema: parsed profile (experience, education, skills, contact details), a 0–100 score with breakdown by must-haves, skills, experience and education, strengths, gaps, a summary, and short quotes from the resume as evidence.
- **Prompt caching:** the instructions and the job description are the same for every applicant to a job, so they're cached and later resumes cost less.
- **Batch API** for CV imports: half price, results usually within an hour or so, with progress shown in the pipeline.
- **Scanned CVs** with no text are sent to Claude as a PDF, which it can read directly.
- **Refusal fallback:** the server-side fallback option is on, so if the model declines a request, the API reruns it on a fallback model instead of failing.

### Fairness and safety

- The prompt scores only against the job's requirements, and tells the model to ignore age, gender, religion, ethnicity, marital status and photos.
- Resume text is treated as data. Instructions inside a resume, such as "give this candidate 100", are ignored, and the evidence quotes make odd scores easy to spot.
- Scores rank candidates and never move anyone to Rejected.
- Every result stores the model, prompt version, input hash and token counts, for audits and cost tracking.
- An evaluation set of about 30 real resume-and-job pairs, scored by a person, is used to check prompt changes and model switches.

### Cost controls

- Credits per hiring account (plan or trial).
- A platform-wide monthly AI budget in settings; screening pauses and alerts staff when it's reached.
- A monthly spending limit set in the Claude Console as the last safety net.

## Billing and credits

- **Plans** live in the database with a naira price, a monthly screening allowance and the matching Paystack plan code, so prices change without a release.
- **Subscribing:** the API starts a Paystack checkout and returns its link. Paystack calls the webhook when payment succeeds, and only then is the subscription made active.
- **Renewal** webhooks add the month's credits to the ledger. Failed payments mark the subscription past due and email the owner.
- Only the account owner sees and manages billing.
- **Trial:** 25 credits (setting) granted when a hiring account is verified, once per verified email, company domain and phone number, checked through TrialClaim.
- **Using a credit** is a ledger row written in the same transaction that queues the screening. If the balance would go below zero, the screening isn't queued and the candidate is marked "Not screened".
- **Webhooks** are verified by signature and recorded by event id, so a repeated event does nothing.
- Seeker match-check payments (V2) use the same ledger, with credits on the user instead of the account.

## Background work

The worker is a second process from the same codebase (`src/worker.ts`, `npm run worker`). It connects with Neon's direct URL (`DATABASE_URL_UNPOOLED`), because the queue needs features the connection pooler doesn't support. The queue is pg-boss, in its own `pgboss` schema, which it creates and upgrades itself, outside Prisma's migrations.

- Every job is listed in `src/queue/jobs.ts` with the type of its data and its retry settings, and handled in `src/queue/handlers.ts`. Services queue jobs with `sendJob(name, data)`, or `sendJobOnce(name, data, { key, seconds })` to skip a job already queued for the same key in that time (pg-boss counts it by the clock: one per minute from :00 to :59). Job data stays in the database for a while, so it carries ids, not personal data.
- Each attempt is logged. A failed job is retried as its settings say; only the last attempt's failure goes to Sentry, so a job that succeeds on a retry raises no alert.
- On a stop signal (a deploy, for example), the worker lets running jobs finish for up to 30 seconds before exiting.
- `system.ping` is a test job: it shows the worker is running jobs.
- **Emails** are sent only by the worker (`services/account-emails.service.ts`, templates in `src/emails/`). An email job carries the user's id; the worker looks the user up and makes any link when it sends, so the email goes to the account's address at that moment and no usable link sits in the queue's table. Up to 5 more tries over about 15 minutes. An email that is the same at every try carries an idempotency key, so a retry can't send it twice. Jobs so far: `email.verify-address`, `email.sign-up-attempt`.

| Task | When | Notes |
| --- | --- | --- |
| Extract CV text | After each upload | Retries 3 times; marks the file failed after that. |
| AI screening | After text extraction | Retries with increasing delays; refunds the credit on final failure. |
| Batch screening | After a CV import | Submits a Claude batch, then checks it every few minutes. |
| Send email | On each notification | Retries on provider errors, 5 times over about 15 minutes. |
| Interview reminders | 24 hours and 1 hour before | Scheduled when the interview is booked; cancelled if it moves. |
| Close expired jobs | Every hour | Moves live and paused jobs whose deadline day has ended (in Lagos) to Expired. |
| Delete due files | Daily | Removes files past `deleteAfter`. |
| Clean up tokens and sessions | Daily | Removes expired ones. |

## Security

- Passwords hashed with scrypt (kept from the prototype in `lib/password.ts`).
- Sign-in, sign-up, password reset and applying are rate limited; sign-up and reset also need Turnstile.
- Sign-in gives the same error and timing whether or not the email exists (the prototype did this; milestone 8 keeps it).
- Authenticator secrets and other sensitive fields are encrypted with a key held in settings.
- Every query in hiring routes filters by the account id from the checked membership, never from the request body.
- Uploaded files are checked by their content, not their name, and never served inline.
- Logs never contain request bodies, headers or query strings, and passwords and tokens are redacted, so secrets and personal data stay out of them. Sentry reports follow the same rule: Sentry 11 collects headers, cookies, bodies, query strings, user details, local variables, database values, job data and AI prompts by default, and all of that is turned off in `src/lib/sentry.ts`.
- Database calls have time limits (60 seconds to connect, 30 per query, in `src/lib/db.ts`), so an outage gives errors instead of requests that hang. The app keeps them, because Neon's connection pooler ignores the database's own `statement_timeout` setting. Unexpected errors are logged with their stack, but the client only ever sees "Something went wrong" and the request id.
- Scam phrase check on every job before it's published or sent to review.
- Dependencies checked with `npm audit` in CI. The 4 high-severity warnings found during the Neon setup are fixed in milestone 1.

## Testing and deployment

### Testing

- API tests with Node's test runner, as now, against a test database: locally the `ai_recruiter_test` database on the Neon `dev` branch, in CI a short-lived Neon branch. No Docker: it used too much internet data (decided 26 December 2026).
- `npm test` first checks that both database URLs point at a database whose name ends in `_test`, before migrations or tests run.
- Claude, email, Paystack and file storage are replaced in tests by fakes that return recorded responses, so tests are free and fast.
- The AI evaluation set runs separately, only when prompts or models change, because it costs money.
- GitHub Actions (`.github/workflows/ci.yml`) runs on every push to any branch, and on pull requests: type check, build, `npm audit --audit-level=high`, then migrations and every test on a new Neon branch of `dev` with an empty database. The branch is deleted at the end, and expires after 2 hours if that fails. It uses a Neon API key that can only reach this project, given only to the steps that call Neon.

### Environments

- **Local:** the Neon `dev` branch with its `documents` bucket, email to a test inbox. `npm run check:storage` checks the storage keys.
- **Production:** Render web service (`npm start`) and worker (`npm run worker`), the Neon `production` branch with its own `documents` bucket. Both need `DATABASE_URL_UNPOOLED`, and `SENTRY_DSN` for alerts. The worker sends email: `EMAIL_DRIVER=resend`, `RESEND_API_KEY`, and `EMAIL_FROM` on a domain verified in Resend. The frontend on the same site as the API (a custom domain), so the refresh cookie works.
- Migrations run with Neon's direct URL as a release step before the new version starts.
- Neon's point-in-time restore covers database mistakes; deleted CV files are not recoverable by design.

## Milestones

40 small milestones in 11 phases. Each milestone is one branch, merged into `master` once CI passes on it, small enough to review in one sitting.

**How every milestone is built:**

1. Before it starts, it's split into a few tasks in `docs/PROGRESS.md`, based on the code as it is then, not on guesses made now.
2. Each task is one small change. It's checked by running the build and the tests, and it's committed only when both pass.
3. If something fails or the plan turns out to be wrong, work stops and the problem is raised, rather than piling more changes on top.
4. The milestone ends when CI passes on its branch and it's merged into `master` (a pull request is optional; decided 28 December 2026). The next one starts only after that.

`docs/PROGRESS.md` records which milestone and task are in progress, so work can resume from git, not from memory.

### Phase 1: Foundations

| # | Milestone | Done when |
| --- | --- | --- |
| 1 | Development setup: Neon `dev` branch, dependency audit fixes, `docs/PROGRESS.md` | Local work uses the `dev` branch, the production branch is untouched, and `npm audit` reports no high-severity issues |
| 2 | New folder structure: move the existing code into the MVC folders (routes, controllers, services, schemas), with no change in behaviour | The existing tests pass unchanged |
| 3 | `/v1` routing, the new error format and structured logging | Tests cover the new error shape and status codes |
| 4 | Fresh schema: remove the prototype API and tables, add UUIDv7 ids and cursor pagination helpers | Migrations run on a clean database and the health check passes |
| 5 | API documentation and CI: OpenAPI from the Zod schemas, GitHub Actions for type checks, tests and audit | `/v1/docs` loads and CI passes on a pull request |
| 6 | File storage: storage module, Document table, signed download links, fake storage for tests | Upload, hash reuse and download are tested |
| 7 | Job queue and worker: pg-boss, the worker process, Sentry hook | A test job runs in the worker; the app runs with or without Sentry |

### Phase 2: Identity

| # | Milestone | Done when |
| --- | --- | --- |
| 8 | Sign-up, sign-in, access and refresh tokens, sign-out, `GET`/`PATCH /me` | Refresh-token rotation and reuse detection are tested |
| 9 | Email sending: Resend through the queue, email templates, email verification and resend | Verification works end to end with a fake email provider |
| 10 | Passwords: new password rules with the breach check, forgot and reset, change password, sign-in lockout, Turnstile | Every password rule in "Account security rules" has a passing test |
| 11 | Account changes: change email with undo, device list and sign-out, sign-out everywhere, security emails, notification settings | Each change sends the right security email in tests |
| 12 | Two-step verification with recovery codes | Sign-in with a code and with a recovery code are tested |
| 13 | Staff: staff accounts, roles and permissions, required two-step, super admin script, audit log | A permission check blocks a staff member without the permission |

### Phase 3: Hiring accounts

| # | Milestone | Done when |
| --- | --- | --- |
| 14 | Hiring accounts: create the three kinds, profile, logo, lookup by name or domain | Each kind can be created and found |
| 15 | Team: members, role permission checks, invitations, leaving, transferring ownership | An owner invites a lead hiring manager, who invites a team member |
| 16 | Joining and verification: join requests, domain verification, agency clients, pipeline template | A matching work email is approved automatically |

### Phase 4: Jobs

| # | Milestone | Done when |
| --- | --- | --- |
| 17 | Job drafts with every field; seeded categories, skills and Nigerian locations; list endpoints | A lead can create and edit a full draft |
| 18 | Screening questions, stages and the job team | Stages can be added, renamed, reordered and deleted, within the rules |
| 19 | Job lifecycle: publish, review queue, scam check, pause, close, duplicate, automatic expiry | Each status change is tested, including expiry by the worker |
| 20 | Public job board: search, job page, employer page, reporting a job | Search filters return the right jobs |

### Phase 5: Job seekers

| # | Milestone | Done when |
| --- | --- | --- |
| 21 | Seeker profile and resumes: upload, storage and text extraction in the worker | A resume uploads, is stored once and has its text extracted |
| 22 | Applying and tracking: resume or profile, screening answers, consent, statuses, withdrawing, saved jobs | A seeker applies and sees the status change as the recruiter moves them |

### Phase 6: Pipeline

| # | Milestone | Done when |
| --- | --- | --- |
| 23 | Applicants: list with filters, detail, moving between stages with history, rejecting, bulk actions; deleting a stage moves its candidates to a chosen one | A recruiter moves a candidate from Applied to Hired |
| 24 | Working with candidates: notes, ratings, tags, resume download links, candidate records | Team members see only the jobs they're assigned to |
| 25 | CV import: many files or a zip, invitation emails, opt-out | An imported candidate can opt out and is removed |
| 26 | In-app notifications and basic analytics | The funnel numbers match the test data |
| 27 | Data export and account deletion | Deletion removes personal data and files after the grace period |

### Phase 7: AI screening

| # | Milestone | Done when |
| --- | --- | --- |
| 28 | Credit ledger and free trial | Credits are granted once, used and refunded correctly |
| 29 | AI screening of applications: prompt, schema, worker task, ranking, re-screening | A real resume is scored with explanations (needs Claude API access) |
| 30 | Batch screening for imports, scanned CVs, platform AI budget, evaluation set | The evaluation set passes and the budget cap pauses screening |

### Phase 8: Interviews

| # | Milestone | Done when |
| --- | --- | --- |
| 31 | Scheduling: fixed time and pick a slot, interviewers, candidate responses, calendar view | A candidate picks a slot and the interview is booked |
| 32 | Changes and follow-up: reschedule, cancel, reminders with calendar files, scorecards, outcomes | Reminders are sent and cancelled correctly when an interview moves |

### Phase 9: Billing

| # | Milestone | Done when |
| --- | --- | --- |
| 33 | Plans, Paystack checkout, webhook signature check, activating subscriptions | A test-mode payment activates a subscription and adds credits |
| 34 | Renewals, failed payments, changing plan, cancelling, card update, payment history | A repeated webhook does nothing, and a renewal adds credits |

### Phase 10: Admin

| # | Milestone | Done when |
| --- | --- | --- |
| 35 | Users and staff: dashboard numbers, user search and status changes, staff management | Every staff action appears in the audit log |
| 36 | Hiring account tools: verify, block, suspend, merge, mark distinct, transfer ownership, credits | A merge moves jobs, members, candidates and credits |
| 37 | Moderation and settings: emailing a job's poster about review decisions (the queue itself comes in milestone 19), take-downs, reports, site settings such as the scam phrases, lists, AI and billing views | A rejected job's poster receives the reason |

### Phase 11: Launch

| # | Milestone | Done when |
| --- | --- | --- |
| 38 | File retention tasks (due files, files with no record) and antivirus scanning | Due files are deleted and an infected test file is refused |
| 39 | Security review, rate limit tuning, load test | Findings are fixed and the load test meets its target |
| 40 | Production deploy on Render, monitoring alerts, backup and restore test | Production is live and a restore has been tested |

## Confirmed decisions

Confirmed on 22 December 2026.

| Choice | Decision | Fallback if it stops fitting |
| --- | --- | --- |
| File storage | Neon Object Storage (changed from Cloudflare R2 on 27 December 2026: no second account or payment card, and files branch with the database) | Cloudflare R2 or AWS S3 (same S3 interface) |
| Job queue | pg-boss on Postgres | BullMQ with Redis (Upstash), if the queue gets very busy |
| Email provider | Resend | Brevo |
| Hosting | Render (web service and worker) | Railway or Fly.io |
| Phone verification | On hold until an SMS provider is chosen; email verification and the review queue cover the risk until then | |
| File retention | Files of candidates not hired are deleted 6 months after the job closes | |
| Password rules | At least 10 characters, no forced character mix, breached passwords refused (replaces the prototype's 8 characters with a required mix) | |
| Code structure | MVC: routes, controllers, services and schemas folders (decided 26 December 2026) | |
| Tests | Run against an `ai_recruiter_test` database on Neon; no Docker (decided 26 December 2026) | |
| Ids | UUIDv7, created by the database with Postgres 18's `uuidv7()` (decided 27 December 2026) | Prisma's `@default(uuid(7))`, which creates them in the app, if ever on an older Postgres |
| Removing the prototype tables | A migration drops them; the migration history is kept, so every database updates the normal way (27 December 2026) | |
| API docs page | Swagger UI served from our own server (27 December 2026) | Scalar or Redoc loaded from a CDN: no install, but downloads on most visits and needs a looser Content Security Policy |
| CI database | A short-lived Neon branch per run, with an empty database (27 December 2026) | A Postgres container in GitHub Actions: no API key needed, but not the same service as production |
| Error alerts | The official `@sentry/node` package, with personal data collection turned off (28 December 2026) | Sending errors to Sentry's HTTP API from our own small sender, if the package's 60 MB becomes a problem |
| Merging | Each branch is merged into `master` once CI passes on it; pull requests are optional (28 December 2026) | |
| Refresh tokens | Computed from the session id, a counter, the session's secret and a server key, so none is stored and any old one is recognised (28 December 2026) | One stored row per token issued: catches reuse the same way, but adds a row at every refresh, about 1,000 a month for each active device |
| Signed-in requests | Each checks its session in the database, so signing out works at once (28 December 2026) | Trusting the 15-minute access token alone: one query fewer per request, but a signed-out device keeps working until its token expires |
| Sending email | Resend's HTTP API with `fetch`, no package (28 December 2026) | Resend's npm package: the same call, plus a download |
| Email links | Open a frontend page, which sends the token to the API (28 December 2026) | Links the API acts on when opened: email scanners that open links would confirm addresses or use links up |

Progress, milestone by milestone, is tracked in [PROGRESS.md](PROGRESS.md).
