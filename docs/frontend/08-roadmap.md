# What's coming

The API is built in 40 milestones; 1 to 16 are done (signing in, accounts, two-step verification, staff, hiring accounts and teams). This page lists what the rest will add, so the frontend can leave room for it.

**These are plans, not promises.** Paths, fields and rules can change while a milestone is built. Build against [api-reference.md](api-reference.md), which only lists what exists, and regenerate it after each milestone (`npm run docs:api`). The full plan is in [../TECHNICAL_PLAN.md](../TECHNICAL_PLAN.md) and progress in [../PROGRESS.md](../PROGRESS.md).

Below, every path starts with `/v1`, and `…` stands for `/v1/accounts/{accountId}`.

## Phase 4: jobs (milestones 17–20)

### 17. Job drafts (in progress)

Leads, admins and owners create jobs; team members can't.

- `POST …/jobs` creates a draft. **Only the title is required**, so a long form can be saved half done; publishing (milestone 19) checks that it's complete. Save drafts as people go.
- `GET …/jobs` (with filters), `GET` and `PATCH …/jobs/{jobId}`, `DELETE` (drafts only).
- Fields include: title, description, category, location (Nigerian state and city) and remote or hybrid work, employment type and level, must-have and nice-to-have requirements, skills (free tags, up to 30), pay (a minimum and maximum in whole units of a currency, naira by default, per hour, day, week, month or year, and whether to show it), apply mode (on AI Recruiter, an external `https` link, or private: not listed), and for agencies a client (or none).
- Each job has a lead who runs it. The owner and admins see every job; a lead sees the jobs they lead.
- **Built already:** the lists for forms, `GET /v1/meta/categories`, `/v1/meta/locations` (Nigeria's 36 states and the FCT, each with its main towns, and areas of Lagos and Abuja) and `/v1/meta/skills` (suggestions while typing; skills on jobs can be any name). Public, and cached for an hour. See [Lists](api-reference.md#lists).

### 18. Questions, stages and the job team

- `PUT …/jobs/{jobId}/questions`: screening questions for applicants.
- `GET`, `POST …/jobs/{jobId}/stages`; `PATCH`, `DELETE …/stages/{stageId}`; `PUT …/stages/order`. Each job starts with a copy of the [pipeline template](06-hiring-accounts-and-teams.md#the-pipeline-template). Deleting a stage moves its candidates to a stage the person chooses.
- `GET`, `PUT …/jobs/{jobId}/team`: who works on the job. Team members see only the jobs they're on.

### 19. Publishing and the job's life

- `POST …/jobs/{jobId}/publish`: live at once for verified accounts; otherwise into a review queue for staff. A scam check runs first.
- `POST …/pause`, `/resume`, `/close` (filled or cancelled, optionally telling candidates), `/duplicate` (a new draft from an old job).
- Jobs expire on their own after a while; the frontend shows statuses such as draft, in review, published, paused, closed and expired.

### 20. The public job board

- `GET /v1/jobs`: search by keywords, location, remote, type, level, pay, date posted and verified employers only.
- `GET /v1/jobs/{jobId}`: the job page, its questions and how to apply.
- `GET /v1/employers/{slug}`: an employer's page with its open jobs.
- `POST /v1/jobs/{jobId}/report`: report a job as a scam or inappropriate.

These pages are public and should load fast and be found by search engines: render them on the server (or pre-render them).

## Phase 5: job seekers (milestones 21–22)

- **Profile and resumes (21):** `/v1/seeker/profile` (create, read, update) and `/v1/seeker/resumes` (upload, list, rename, set the default, delete, download). Uploaded resumes are read in the background, and the profile can be filled from them.
- **Applying and tracking (22):** `POST /v1/jobs/{jobId}/apply` with a resume or the profile, answers, a cover letter and consent. `/v1/seeker/applications` lists them with a simple status; seekers can withdraw. Saved jobs at `/v1/seeker/saved-jobs`.

Seekers see a simple status worked out from the stage's type, not the stage's name: such as "Applied", "In review", "Interviewing", "Offer", "Hired" or "Not selected". Recruiters can rename stages without confusing anyone.

## Phase 6: the pipeline (milestones 23–27)

- **Applicants (23):** `GET …/jobs/{jobId}/applications` with filters (stage, score, skills, experience, tags, text) and sorting; one application's detail; `POST …/applications/{appId}/move` (with history), `/reject` (with a reason, optionally emailing them) and `POST …/applications/bulk`. A board with a column per stage, and a list view, are the usual screens.
- **Working with candidates (24):** notes, star ratings, tags, resume download links, and a search of everyone who has applied to the account (`…/candidates`).
- **CV import (25):** upload many CVs or a zip into a job (`POST …/jobs/{jobId}/imports`), with progress (`GET …/imports/{importId}`). Imported people get an email and can remove themselves at `/candidate-opt-out/{token}` (a new email link page).
- **Notifications and analytics (26):** in-app notifications (a bell with a count) and numbers per job and per account: funnel, conversion, time in each stage, sources.
- **Data rights (27):** export your data and delete your account, after a grace period.

## Phase 7: AI screening (milestones 28–30)

- **Credits (28):** each AI screening uses a credit; new accounts get a free trial once. Show the balance in hiring mode.
- **Screening (29):** applications are scored against the job, with explanations: strengths, gaps and how each requirement is met. Lists sort by score; `POST …/applications/{appId}/screen` screens again. Scores arrive in the background, a little after the application: show "Screening…" until then.
- **Batches (30):** screen imported CVs, including scanned ones.

Show AI scores as advice, with their explanations, never as a decision.

## Phase 8: interviews (milestones 31–32)

- **Scheduling (31):** `POST …/applications/{appId}/interviews` with a fixed time or a few times to choose from, length, time zone (West Africa Time by default), place or link, and interviewers. A calendar at `GET …/interviews`. Seekers confirm, pick a time or ask for another at `/v1/seeker/interviews/...`.
- **Follow-up (32):** reschedule, cancel, reminders with calendar files, outcomes (done, no-show), and scorecards (`…/interviews/{id}/scorecards`), hidden from an interviewer until they submit their own.

## Phase 9: billing (milestones 33–34)

Subscriptions through Paystack, in naira:

- `GET /v1/plans` (public): plans and prices, for the pricing page.
- `GET …/billing`, `POST …/billing/checkout` (returns a Paystack link: send the browser there), `/change-plan`, `/cancel`, `/card`, `GET …/billing/payments`, and `GET …/credits` for the credit history.
- After paying, Paystack sends the person back to the frontend; the plan becomes active when Paystack tells the API, which can take a few seconds: show "Confirming your payment…" and check `GET …/billing` again.

## Phase 10: the admin console (milestones 35–37)

Staff tools, each behind a permission from `GET /v1/admin/me`:

- **35:** dashboard numbers, user search, suspending and banning, signing users out, sending password resets, and managing staff and their roles.
- **36:** hiring accounts: verify, block, suspend, merge duplicates, transfer ownership, add credits; admin verification requests (`POST …/verification-request` from the owner's side).
- **37:** the job review queue, take-downs, user reports, site settings, the lists used in forms, and AI and billing views.

## Phase 11: launch (milestones 38–40)

File clean-up and virus scanning, a security review and load test, then production on Render with monitoring and tested backups. Before launch, agree the production frontend address with the backend: cookies need the frontend and API on the same site ([02-setup-and-connecting.md](02-setup-and-connecting.md#cookies-cors-and-domains)).

## Later (V2)

Job alerts by email, a paid "How well do I match?" check for seekers, AI-drafted job descriptions, booking links from interviewers' weekly availability, and searching seeker profiles.
