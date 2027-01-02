# Progress

Where the rebuild stands. Update this file in the same commit as the work it describes. The milestones and their "done when" tests are in [TECHNICAL_PLAN.md](TECHNICAL_PLAN.md#milestones).

## Current: milestone 20, the public job board: search, job pages, employer pages and reporting a job

Branch: `milestone-20-public-job-board`, from `master`.

**Done when:** search filters return the right jobs.

Decisions for this milestone:

- **Public means no sign-in:** `GET /v1/jobs`, `GET /v1/jobs/{jobId}` and `GET /v1/employers/{slug}` answer anyone. They're limited per IP address, generously, since many people on Nigerian mobile networks share one, and answers can be cached for a minute. Reporting a job needs a signed-in user with a confirmed email.
- **What the public sees:**
  - Search lists `published` jobs only.
  - A job's page opens for `published` and `paused` jobs; a paused one says it isn't taking applications. Closed and expired jobs answer `410 GONE`, so old links say the job has ended. Drafts and jobs in review answer `404`, as if they didn't exist.
  - Jobs from hiring accounts that are suspended, blocked or closed are hidden everywhere (`404`).
- **A public job shows** its fields and locations, the employer (name, logo, kind, whether it's verified, and a link to its page), and for an agency's job the client's name, or "Confidential client". Pay shows only when `showPay` is on. Screening questions show their prompts, types, options and whether they're required, but never the accepted answers: dealbreakers stay secret. The lead, the team, the stages, staff notes and the scam check's matches are never public.
- **Individuals** show their first name and area only, on their jobs and their page.
- **Employer pages:** each hiring account gets a slug, such as `/employers/paystack`, made from its name when it's created. A number is added if the name is taken, and individuals get their first name and a short random part, so the address doesn't carry their full name. Existing accounts get one from the migration. A slug doesn't change when the account is renamed, so links keep working. The page shows the account's public profile and its published jobs.
- **Search:**
  - **Keywords** (`q`) use Postgres full-text search with English word forms, so "developers" finds "developer". The title counts most, then skills, then the description and the rest. An indexed column, kept up to date by the database, does the work, with no extra service.
  - **Filters:** category, location (a state includes its cities), work arrangement, employment type and seniority (each can take several values), verified employers only, and date posted (the last 1, 3, 7, 14 or 30 days).
  - **Pay:** `payFrom`, in naira a month. It matches monthly naira jobs that show their pay and whose top figure reaches it. Other periods and currencies can come later.
  - **Order:** newest first (by when the job went live), or best match when there are keywords.
  - **Pages:** numbered pages with the total ("1,234 jobs"), rather than the cursors used elsewhere: job boards show page numbers, and search engines can follow them. Up to 50 jobs a page.
- **Reporting a job:** a reason (scam, misleading, discriminatory, offensive or other) and optional details, up to 1,000 characters. One report per person per job, and at most 10 a day per person. Reports are kept for staff, who act on them in milestone 37; a report doesn't change the job on its own yet.

| Task | Status | Notes |
| --- | --- | --- |
| 1. The public job page: what's shown and hidden, paused, closed and expired jobs, limits and caching | Done | `GET /v1/jobs/{jobId}` (`services/public-jobs.service.ts`), under a new "Job board" tag in the docs. The public view lists its fields one by one, so a new column never goes public by accident, and the response schema is strict. Pay shows as one `pay` object, or `null` when hidden; questions without their accepted answers; the employer as name, kind, `verified` and logo; an agency's client by name unless confidential. Answers carry `Cache-Control: public, max-age=60`. One limit for all the public pages (`publicReads`: 600 a minute per IP address). Tests: `test/public-jobs.test.ts`. |
| 2. Employer pages: slugs for hiring accounts, and each account's public page with its open jobs | Done | Migration `add_employer_slugs`: `HiringAccount.slug`, unique, in lowercase letters, digits and dashes. A trigger makes it when an account is inserted, whoever inserts it, with `hiring_account_slug()`: accents removed (the `unaccent` extension, so "Ọlá Foods" is `ola-foods`), `-2`, `-3`… when taken, and for individuals their first name and six random characters. Existing accounts got one, oldest first. `GET /v1/employers/{slug}` shows the public profile (individuals: first name and area only), how many jobs are live, and the newest 20 as `PublicJobSummary`, the list shape search will use. Jobs' `employer` and members' view of their account gain `slug`. CI caught a race: two accounts with the same name created at the same moment both picked the same free slug, and the second failed with a 500. Migration `lock_employer_slugs` makes them take turns (a lock on the name, held until the transaction ends), and the test now creates a second account while the first's transaction is still open. Both migrations applied to the test database and `dev`. |
| 3. Search: the full-text column and index, keywords, filters, order and pages | Done | `GET /v1/jobs` (`searchJobs` in `services/public-jobs.service.ts`). Migration `add_job_search`: `Job.searchVector`, a `tsvector` that a trigger fills on every insert and whenever the words change (`job_search_vector()`: the title weighs most, then skills, then the description, must-haves and responsibilities, then the rest, in English word forms), with a GIN index, and an index on status and `publishedAt` for newest first. Keywords go through `websearch_to_tsquery`, so quotes, `or` and `-word` work and no input can cause an error. The filters and the order are SQL built from `Prisma.sql` pieces (values are always parameters); the jobs on the page are then loaded with `summaryInclude`. A filter with several values repeats the parameter (`?seniority=mid&seniority=senior`). The answer is `{ data, total, page, limit, pages }`: 20 a page by default, up to 50, up to page 500. Private jobs (`applyMode: private`, "not listed") are left out of search and, a fix to task 2, of employers' pages; their page still opens from a link. Nothing about the employer is in the searched words, so an individual's full name or a confidential client can't be found by searching. Also fixed: a queue test that failed once in CI (it changed a queue's settings while another test file, starting the queue, put them back) now has a pg-boss schema of its own. Applied to the test database and `dev`. |
| 4. Reporting a job | Planned | |
| 5. Docs (including what search engines need from job pages), and the "done when" test | Planned | |

## Notes for later

- **The frontend's server shares one IP address.** If the frontend renders job pages on its own server, as the roadmap suggests, every visitor's request reaches the API from that server, and the public limit (600 a minute per address, `publicReads` in `middleware/rate-limit.ts`) would apply to all of them together. Before launch, give the frontend a key that skips it, or have it cache pages.
- **A sitemap for search engines:** the job board's pages should be listed in a sitemap. The frontend can build one from the search endpoint for now; a lighter feed of open job and employer addresses, with when each last changed, is worth adding when there are thousands of jobs.
- **Reports don't act on their own yet.** Milestone 37 gives staff the reports. Consider sending a live job back to review after several reports from different people, counted from when it last went live.
- **Search skips common English words,** so "IT" on its own finds nothing ("IT support" searches for "support"). If people search like that, add a copy of the title without word forms or skipped words.
- **Employers' names aren't searchable:** people filter by employer instead. Adding names to the searched words must use an individual's first name only.
- **Slugs don't follow renames.** A renamed account keeps its old address, which could mislead once a name changes a lot. Staff tools (milestone 36) should let staff change a slug, and old slugs could redirect.
- **Before sending real email:** the Resend account exists (its API key is only in the local `.env`). Verify a domain there (Resend's free test sender only delivers to the account owner's address), then set `EMAIL_DRIVER=resend`, `EMAIL_FROM` and `RESEND_API_KEY` for the worker on the host. Make a new key for the host rather than copying the local one.
- **Nobody is told when an invitation is accepted or declined, or when a member is removed.** In-app notifications (milestone 26) can cover it.
- **Nobody is told when a departing lead's jobs pass to them** (the remover, or the owner when a lead leaves). Notifications (milestone 26) should say which jobs, so they can hand them to another lead.
- **Invitation emails carry names users typed** (the account's and the inviter's). The confirmed-email rule and the limits make spam costly; if invitations are misused anyway, add a way to report them.
- **Owners can't turn off joining by email domain.** A verified account takes anyone with a confirmed address at its domain, as Slack does; ex-staff whose mailbox still works could join, and an admin removes them. Add a setting if customers ask.
- **Pending join requests never expire**, and with 10 at most per person, someone could wait on accounts that never answer; they can withdraw. Expire them after 30 days if it happens, with the daily clean-up job.
- **Renaming a verified account isn't checked.** Staff tools (milestone 36) should flag name changes on verified accounts, so a verified badge can't be moved to another name.
- **Answered, cancelled and expired invitations stay.** The daily clean-up job, when it exists, should delete those older than 90 days (the daily limit only needs the last day), and the same for answered join requests (the 7-day wait needs only the last week) and used or expired domain codes (the daily limit needs only the last day).
- **Lookup's name search reads every row** (`ILIKE '%…%'`). Add a trigram index (`pg_trgm`) on `HiringAccount.name` when there are tens of thousands of accounts.
- **Suspended, blocked and closed accounts are only hidden from lookup** for now; their members can still edit them. Milestone 36 (staff tools for hiring accounts) decides what each status stops.
- **Expired sessions stay in the table** until their refresh token comes back, used or expired `SignInChallenge` rows stay too, `SignInThrottle` rows stay after 15 minutes without a failure, when they no longer count, and `KnownDevice` rows stay forever (delete those unseen for over a year, when their cookie has expired). Add a daily clean-up job for both (with the file clean-up), once the worker has scheduled jobs.
- **Sign-in limits are per IP address**, and many people on Nigerian mobile networks share one. Milestone 10 added per-email counts and gave IP addresses a higher limit (20 free failures, a lock at 50), but one busy network address could still be locked. Watch for it after launch.
- **Set `ENCRYPTION_KEY` on the host, and keep a copy somewhere safe.** Losing or changing it breaks every user's two-step verification. Changing keys later needs a second key and the `v2.` prefix `lib/encryption.ts` leaves room for.
- **Make the first super admin on production** with `npm run staff:super-admin`, with `DATABASE_URL` set to production's direct URL in the shell, then sign in and turn on two-step verification at once: until then, anyone who learns the password could turn it on with their own phone. Write down how support checks who someone is before resetting their two-step.
- **Users' own security changes aren't in the audit log** (password, email and two-step changes they make themselves); the security emails cover them. Add them if support needs the history.
- **The audit log can't be trimmed:** its trigger refuses deletes. If a retention period is ever needed, a migration has to drop the trigger for the clean-up.
- **Set `TRUST_PROXY` on the host.** Behind Render's proxy, every request would otherwise seem to come from the proxy, so the per-IP sign-in count would lock everyone at once.
- **Production file storage before launch:** create the `documents` bucket on the `production` branch, pull its keys into the host's settings, and run `npm run check:storage` there. Check Neon Object Storage's free allowance and prices first (neon.com was unreachable when it was chosen).
- **Protect the `production` Neon branch before launch.** CI's API key can change or delete anything in the project, `production` included. Protected branches need a paid Neon plan; the other option is a separate Neon project for CI.
- **Old commits overwrite `.env.test`.** Before commit `bea43c7`, `.env.test` was tracked with throwaway values. Checking out an older commit (or an old branch) replaces your local `.env.test` without warning, and coming back deletes it, because git treats ignored files as safe to overwrite. This happened once while merging milestones 1 and 2. Recreate it with the `neon cs` commands in `.env.test.example`.
- **Remove the `overrides`** in `package.json` when Prisma is upgraded to a version that no longer pins the vulnerable `effect` and `mysql2` versions. Prisma 8 is a separate decision: on 23 December 2026 its newest build on npm's `latest` tag was still a release candidate.
- **The 10-second refresh grace may be short for slow mobile networks.** A refresh that arrives with the previous token more than 10 seconds after the token changed counts as a copied token and signs out every device (`REFRESH_GRACE_MS` in `services/auth.service.ts`). A request delayed that long on a bad connection would do the same. On 28 December 2026, `test/sessions.test.ts` failed this way twice locally, with each database round trip from here taking several seconds. Decide whether to lengthen it (to 30 or 60 seconds, as some providers allow) before launch.
- **`sslmode` warning:** the `pg` driver warns that `sslmode=require` will mean weaker certificate checks in its next major version. Before upgrading to `pg` 9, change the URLs to `sslmode=verify-full`.

## Completed milestones

### Milestone 19, a job's life: publishing, review, pausing, closing and expiry

Merged into `master` on 2 January 2027 after CI passed on the branch with all 275 tests. The "done when" test held: every action on a job in every status either lands where planned or answers `409` and leaves the job as it was, and the real worker expires live and paused jobs once their deadline day has ended.

Decisions for this milestone:

- **How a job moves between statuses:**
  - `draft` → `published`, or → `pending_review` when staff should look first (below).
  - `pending_review` → `published` when staff approve it, or back to `draft` when staff send it back with a note the poster sees, or when the poster withdraws it to change something.
  - `published` ⇄ `paused`: a paused job takes no applications. (Planned as "stays listed"; milestone 20 settled it: paused jobs leave search, but their page still opens.)
  - `published` or `paused` → `closed`, as filled or cancelled, by the job's lead, the owner or an admin.
  - `published` or `paused` → `expired`, by the worker, once its deadline day has ended in Lagos.
  - Closed and expired jobs are finished: they can't be edited or reopened. Duplicating one makes a new draft to post again.
- **Publishing needs a complete job:** a title, a description of at least 100 characters, a category, an employment type, a work arrangement, at least one location unless the job is remote, a link for external jobs, and a deadline that hasn't passed if one is set. The answer lists everything missing at once. A job without a deadline gets one 30 days ahead when it's published, so every live job ends.
- **Who goes to review:** jobs from unverified accounts and from individuals, domestic jobs (category `domestic-work`), and any job the scam check flags, whoever posts it. Everyone else's jobs go live at once.
- **The scam check** looks for phrases that ask applicants for money, such as a registration, processing or training fee, in a job's title, description and other text, when it's published and whenever a live job's text changes. The phrases are kept in code for now; staff edit them from milestone 37. A match never rejects a job on its own: it goes to review, and staff see which phrases matched. An edit that trips it sends a live job back to review.
- **The review queue for staff** with `jobs.moderate`: oldest first. Staff approve a job, or send it back to draft with a note (required), which the poster sees on the job until they publish again. Each decision goes in the audit log. Emailing the poster, take-downs and reports come in milestone 37.
- **A posting limit for unverified accounts:** at most 5 jobs published, paused or waiting for review at once. Verified accounts have no limit for now.
- **Live jobs (published or paused) can still be edited**, with the scam check above. Which fields lock once applications arrive is decided with applying, in milestone 22.
- **Duplicating** copies a job's fields, locations, stages, screening questions and team into a new draft with the same lead and no deadline. Whoever edits a job can duplicate it, whatever its status.
- **Expiry:** the worker's first scheduled task, every hour. A job expires once its deadline day has ended in Lagos.

| Task | Status | Notes |
| --- | --- | --- |
| 1. Publishing: what a complete job needs, the scam check, who goes to review, and the posting limit | Done | `POST …/jobs/{jobId}/publish` in `services/job-lifecycle.service.ts`, for whoever edits the job. A job that isn't complete answers `409 JOB_INCOMPLETE` (a new error code) with a detail per missing field. The scam check (`lib/scam-check.ts`) reads the job's text and its screening questions; what it matches is stored in `flaggedPhrases` for staff and never shown to the poster. Unverified accounts lock their row while publishing, so two publishes can't both slip under the limit of 5. Migration `add_job_lifecycle` adds `publishedAt`, `submittedAt`, `reviewNote`, `flaggedPhrases`, `closedAt` and `closeReason`, with a check that each status has the fields it needs (every live job has a deadline, a closed one a reason), and indexes for the review queue and expiry. Jobs and summaries gain `publishedAt`; jobs also `reviewNote`, `closedAt` and `closeReason`. Tests: `test/job-lifecycle.test.ts`. |
| 2. The review queue for staff: listing, approving and sending back; withdrawing from review | Done | Staff with `jobs.moderate` use `/v1/admin/jobs` (`services/job-review.service.ts`): `GET /review-queue` lists waiting jobs oldest first, with their poster and why each needs a look (`reasons`, worked out by the same rule publishing uses); `GET /{jobId}` shows any job with its screening questions and what the scam check matched; `POST /{jobId}/approve` puts it live (not if its account can't post or its deadline has passed); `POST /{jobId}/reject` sends it back to draft with a required note, which the poster sees as `reviewNote` until they publish again. Both decisions go in the audit log (`jobs.approve`, `jobs.reject`, with the job as the target). The poster can take a job out of review with `POST …/jobs/{jobId}/withdraw`. Also fixes an older jobs test that set a job live without the fields a live job now needs: task 1's CI run caught it (268 of 269 passed). |
| 3. Pausing, resuming and closing; editing live jobs; closed and expired jobs are finished | Done | `POST …/jobs/{jobId}/pause`, `/resume` and `/close` (with `reason`: `filled` or `cancelled`), for whoever edits the job. A paused job keeps its deadline; resuming one whose deadline has passed answers `JOB_INCOMPLETE`. The publishing rules moved to `services/job-rules.ts`, shared by publishing, staff review and edits. An edit to a job that isn't a draft (its fields or its questions) must leave it complete, and a live job can't lose its deadline. The scam check runs again after the edit: a live or paused job goes back to review if it matches something new, or moves into domestic work; phrases staff already approved don't send it back. Closed and expired jobs answer `409` to edits of their fields, stages and questions; their team can still change, so the right people keep seeing the job's history. |
| 4. Duplicating, and expiry by the worker | Done | `POST …/jobs/{jobId}/duplicate` copies a job in any status into a new draft: its fields, locations, stages, questions and team, with the same lead and no deadline. The fields copied are listed in `COPIED` in `services/job-lifecycle.service.ts`, so a new column isn't copied by accident. Expiry is the worker's first scheduled job: `SCHEDULES` in `queue/jobs.ts` queues `jobs.expire` at the start of every hour (Lagos time), and `prepareSchedules` in `lib/queue.ts` puts the timetable in place when the worker starts, dropping schedules no longer listed. A run missed while no worker was up is made up once. It expires live and paused jobs whose deadline is before today in Lagos, setting `closedAt`. Tested through the real worker in `test/worker.test.ts`. |
| 5. Docs, and the "done when" test | Done | The "done when" test in `test/job-lifecycle.test.ts` tries every action (publish, withdraw, approve, send back, pause, resume, close, edit) on a job in every status: the allowed ones land in the planned status, and every other answers `409` and leaves the job as it was. Any job duplicates into a draft. Expiry by the worker is tested in `test/worker.test.ts`. Docs: `docs/frontend/09-jobs.md` gains "A job's life" (statuses and suggested labels, what publishing needs, review, editing live jobs, pausing, closing, expiry, duplicating and the staff review queue); `JOB_INCOMPLETE` is in `03-api-conventions.md`; the roadmap, screens, the frontend README, the README's jobs bullet and the technical plan's routes and expiry row are brought up to date. |

### Milestone 18, stages, screening questions and the job team

Merged into `master` on 1 January 2027 after CI passed on the branch with all 265 tests. The "done when" test held: a lead adds, renames, reorders and deletes a job's stages, the rules hold in the database after every change, and changes that would break them are refused. Moving a deleted stage's candidates moved to milestone 23, which adds candidates. Along the way, jobs gained `canEdit`, so screens can hide edit controls from people who are only on a job's team.

Decisions for this milestone:

- **Each job gets its own copy of the pipeline template** when it's created, so changing the template never changes existing jobs, and changing a job's stages never changes the template. Jobs made before this milestone get their account's template (or the defaults) from the migration.
- **A job's stages keep the template's rules**: the one `applied` stage first; `hired`, `rejected` and `withdrawn` last, once each; 4 to 20 stages; names unique in any case. Those four are fixed: they can be renamed, not moved past the rules or deleted. Stages between them can be added anywhere between, renamed, reordered and deleted. A stage's type never changes once it exists (seekers' statuses and reports depend on it); to change one, add a stage and delete the old one. Changes to one job's stages wait for each other (the job's row is locked), so two people editing at once can't break the rules.
- **Interview stages say how they're scheduled**: `fixed_time` (the recruiter sets a time; the default) or `pick_slot` (the candidate picks one of the times offered). Milestone 31 uses it.
- **Screening questions**: up to 10 a job, each yes/no, multiple choice (one answer or several) or short text (answers up to 500 characters), and required or optional. A yes/no or multiple choice question becomes a dealbreaker by listing the answers that are accepted: applicants who answer otherwise are rejected automatically when applying arrives (milestone 22). Short text can't be a dealbreaker. Saving replaces the whole list, but a question sent with its id keeps that id, so answers stay linked to it.
- **The job team** is who works on a job besides its lead: team members, and other lead hiring managers. The owner and admins see every job anyway. The job's lead, the owner and admins choose it; at most 50 people. Team members see the jobs they're on; a lead on another lead's job sees it too. Neither edits it. A removed member leaves every team.

| Task | Status | Notes |
| --- | --- | --- |
| 1. Each job's stages: the table, a copy of the template for every job, and listing them | Done | `JobStage` (migration `add_job_stages`): a new job gets a copy of its account's pipeline template (`services/stages.service.ts`), and jobs made before the migration got one from it; changing the template later doesn't change existing jobs. Interview stages say how they're scheduled (`fixed_time` to start with, or `pick_slot`); no other stage does. The database keeps the rules: names trimmed and unique in any case; a stage's type never changes; and, checked when each transaction ends so stages can swap places, 4 to 20 stages numbered from 0 with no gaps, the one `applied` stage first and `hired`, `rejected` and `withdrawn` last, once each. `GET …/jobs/{jobId}/stages` for anyone who can see the job. Tests: `test/stages.test.ts`. |
| 2. Changing stages: add, rename, schedule, reorder and delete, within the rules | Done | `POST …/stages` (just before hired, rejected and withdrawn unless `position` says where; any type but the four fixed ones; at most 20, otherwise `409`), `PATCH …/stages/{stageId}` (`name`, and `scheduling` for interview stages), `PUT …/stages/order` (every stage once; the fixed ones stay where they are) and `DELETE …/stages/{stageId}` (not the fixed ones: `409`). For the owner, admins and the job's lead. Each change locks the job row, so changes to one job's stages happen one at a time, and answers the stages afterwards (the delete answers `204`). A name another stage uses, in any case, is a `400` on `name`. Same test file. |
| 3. Screening questions | Done | `GET …/jobs/{jobId}/questions` for anyone who can see the job; `PUT` (the owner, admins and the job's lead) replaces the list: questions sent with an `id` keep it, so answers given later stay attached, and the job's others are deleted. `ScreeningQuestion` (migration `add_screening_questions`): up to 10 a job, of types `yes_no`, `single_choice`, `multiple_choice` (2 to 10 options, unique in any case) and `short_text` (answers up to 500 characters, checked from milestone 20); each required or optional; prompts unique in any case. A dealbreaker lists the answers that pass: only on required questions, never on short text, `yes` or `no` for yes/no, and some of the options but not all for choices (a `multiple_choice` applicant passes by picking at least one). The database checks the same, and a question's type never changes. Tests: `test/questions.test.ts`. |
| 4. The job team, and the jobs team members see | Done | `GET …/jobs/{jobId}/team` for anyone who can see the job; `PUT` (the owner, admins and the job's lead) replaces it with up to 50 team members and lead hiring managers in the account, but not the job's lead. `JobTeamMember` (migration `add_job_team`): triggers keep the team to those members, take a member off every team when they're removed or become an admin or the owner, and off a job's team when they become its lead. Members on a team see the job, its stages, questions and team, and list it, but don't edit it: `findEditableJob` answers `403` for them and `404` for anyone who can't see the job. Tests: `test/job-team.test.ts`. |
| 5. Docs, and the "done when" test | Done | `docs/TECHNICAL_PLAN.md` (job access, the jobs data model and endpoints), the README, and the frontend guide: `09-jobs.md` gains stages, screening questions and the job's team, and 01, 06, 08 and the index follow. Jobs and job summaries gain `canEdit`, so screens can hide edit controls from the team. The "done when" test (in `test/stages.test.ts`): a lead adds, renames, reorders and deletes stages, the rules hold in the database after every change, and changes that would break them are refused. |

### Milestone 17, job drafts

Merged into `master` on 31 December 2026 after CI passed on the branch with all 255 tests. The "done when" test held: a lead creates a draft with every field and then changes every field (table below). Along the way, the API reference for the frontend gained a script (`npm run docs:api`), and browsers can read `Retry-After`.

Decisions for this milestone:

- **Categories, skills and locations are tables, filled by a migration**, so every database (test, `dev`, production) has the same lists from the start; staff edit them in milestone 36. Categories cover domestic and blue-collar work as well as office roles. Locations are Nigeria's 36 states and the FCT, each with its main cities and areas, keyed by country code (`NG`): adding a country is adding rows.
- **A job's skills are free tags** (up to 30, matched in any case), as seekers' will be; the skills table only suggests names while typing.
- **Everything but the title is optional in a draft**, so a long form can be saved half done. Publishing (milestone 19) checks that a job is complete.
- **Leads and above create jobs**; team members can't. Each job has a lead, who runs it: a lead's jobs are their own, and the owner and admins can make a job for any lead or for themselves. The owner and admins see and edit every job, a lead the jobs they lead; team members see the jobs they're put on (milestone 18).
- **Pay is in whole units of the job's currency** (naira unless set; ISO 4217 codes): a minimum and maximum per hour, day, week, month or year, and whether to show it.
- **Apply mode:** on the platform, an external link (`https` only), or private (not listed; for candidates the recruiter brings in).
- **An agency names one of its clients for a job**, or none. A client that jobs name can't be deleted, so a job never loses its client.
- **A removed or departing lead's jobs pass on:** to whoever removed them, or to the owner when the lead leaves.
- **Only drafts can be deleted**; published jobs are closed instead (milestone 19).

| Task | Status | Notes |
| --- | --- | --- |
| 1. Categories, skills and Nigerian locations, and their lists | Done | `GET /v1/meta/categories`, `/locations` and `/skills` in `services/meta.service.ts`: public, cached for an hour, 300 a minute per IP address. Migration `add_categories_locations_skills` creates and fills `Category` (38, with slug ids such as `domestic-work`), `Location` (the 37 states by ISO 3166-2 code, such as `NG-LA`, and 211 cities and areas, such as `NG-LA-ikeja`; a check keeps it to two levels) and `Skill` (223 suggestions); names are unique in any case. Sorted in code, so the order doesn't depend on the database's collation. Tests: `test/meta.test.ts`. |
| 2. Creating a draft: the job and every field | Done | `POST /v1/accounts/{id}/jobs` in `services/jobs.service.ts` (new permissions `jobs.create`: leads and above; `jobs.manage-all`: the owner and admins, who may name a lead hiring manager as the lead). `Job` and `JobLocation` (migration `add_jobs`): every field in the scope but screening questions, stages and the team (milestone 18). Checks on every field (two SQL functions keep text lists trimmed, short and, for tags, unique in any case); triggers keep the lead an owner, admin or lead in the account, the client the agency's own, and at most 10 locations, and stop a member who leads jobs becoming a team member. The lead and client keys are `NO ACTION`, so deleting a whole account still works. Tests: `test/jobs.test.ts`. |
| 3. Reading, listing and editing jobs | Done | `GET …/jobs` (paged, newest first; filters `status`, `leadId`, `clientId`; a short summary per job), `GET` and `PATCH …/jobs/{jobId}`. The owner and admins see and edit every job and can hand one to a lead hiring manager or themselves; a lead sees and edits the jobs they lead; team members see none until milestone 18. A job the caller can't see is a `404`. Only the fields sent change, a list replaces the old one, and changing `workArrangement` or `applyMode` clears the fields that depend on it unless they're sent too. Same test file. |
| 4. Deleting drafts; clients in use; a departing lead's jobs | Done | `DELETE …/jobs/{jobId}` for drafts only (`409` otherwise), by whoever may edit the job. Deleting a client that jobs name is a `409` saying how many. `passJobs` (in `services/jobs.service.ts`) runs in the same transaction as removing a member (their jobs go to whoever removed them), leaving (to the owner) and a role change to team member (to whoever changed it); the database refuses those changes while the member still leads jobs. Same test file. |
| 5. Docs, and the "done when" test | Done | The plan's data model and job endpoints say what was built; the README covers jobs and the lists; the frontend guide has a new page, `docs/frontend/09-jobs.md`, and its role table, team page and roadmap are updated. The "done when" test in `test/jobs.test.ts`: a lead creates a draft with every field, then changes every field in one edit. Migrations applied to `dev`. |

### Milestone 16, joining and verification

Merged into `master` on 30 December 2026 after CI passed on the branch with all 246 tests. The "done when" test held: a matching work email is approved automatically (table below).

Decisions for this milestone:

- **Domain verification proves the account controls its website's domain.** An owner or admin names an address at exactly that domain; a 6-digit code goes to it, works for 30 minutes and allows 5 tries. If the address is their own account's, already confirmed, the account is verified at once. Like invitation links, the code is computed from the request's id with a server key, so nothing usable is stored and a retried email carries the same code. At most 5 codes a day per account. Changing the website of a domain-verified account to another domain makes it unverified again.
- **Domains match exactly** (`www.` aside): an address at `acme.ng` doesn't verify `careers.acme.ng`, nor the other way round. Matching parent domains would need the public suffix list, and a parent can hold unrelated sites (such as a university's student addresses under its main domain).
- **Anyone signed in can ask to join a company or agency** (not an individual's account, nor a closed or suspended one), with a short message. The owner and admins are emailed and approve, choosing a role below their own, or reject; the person is emailed either way. One pending request per person per account; after a rejection they can ask again 7 days later; at most 10 pending requests per person.
- **A confirmed work email at a verified account's domain is approved at once**, as a team member. Only for accounts verified by domain or by staff: otherwise anyone could make an account for someone else's domain and collect its staff.
- **Agency clients** are the companies an agency hires for: a name, and optionally a website, industry and description, each marked confidential or not. Listings (milestone 20) show the name or "Confidential client". Only agencies have them; leads and above manage them (leads post jobs). At most 500 per agency, names unique within it.
- **The pipeline template** is the stages new jobs start with (milestone 18 copies it into each job): the scope's defaults until an owner or admin changes it. Each stage has a name and a fixed type (applied, screening, shortlisted, assessment, interview, offer, hired, rejected, withdrawn or other), so analytics and seekers' statuses keep working. It starts with the one Applied stage and ends with Hired, Rejected and Withdrawn, once each; at most 20 stages, names unique.
- **Asking staff to verify an account** (`POST …/verification-request`) comes with the staff review in milestone 36, and trial credits for verified accounts with billing.

| Task | Status | Notes |
| --- | --- | --- |
| 1. Domain verification | Done | `POST /v1/accounts/{id}/domain-verification` and `…/confirm`, for the owner and admins. A `DomainVerification` row per code (attempts, expiry); accounts get `verifiedAt`. Tests: `test/domain-verification.test.ts`. |
| 2. Join requests: ask, review, approve, reject | Done | `POST`, `GET …/join-requests`; `POST …/{id}/approve`, `/reject` (new permission `join-requests.review`: owner and admins). Asking needs a confirmed email. The person sees and withdraws their own at `/v1/join-requests`. Accepting an invitation, or joining, closes the person's pending request and invitations to that account. Tests: `test/join-requests.test.ts`. |
| 3. Automatic approval for a matching work email | Done | In `askToJoin`: approved as a team member at once, and the owner and admins are told who joined and why. A request made before the account was verified is replaced. Same test file. |
| 4. Agency clients | Done | `GET` (any member), `POST`, `PATCH`, `DELETE …/clients` (new permission `clients.manage`: leads and above) in `services/clients.service.ts`. `AgencyClient` (migration `add_agency_clients_and_pipeline_template`): a unique index on the agency and `lower(name)`, and a trigger that the account is an agency. Tests: `test/clients.test.ts`. |
| 5. The pipeline template | Done | `GET` (any member), `PUT` and `DELETE …/pipeline-template` (new permission `pipeline.manage`: owner and admins). Stage types and the defaults are in `lib/pipeline.ts` for milestone 18; the template is `HiringAccount.pipelineTemplate`, null for the defaults (sending the defaults stores null). Tests: `test/pipeline-template.test.ts`. |
| 6. Docs, and the "done when" test | Done | The plan's data model and account endpoints say what was built; the README covers joining and domain verification. Migrations applied to `dev`. |

The "done when" test, and the other rules with theirs:

| Rule | Tests |
| --- | --- |
| A matching work email is approved automatically: a confirmed address at a verified account's domain joins at once as a team member | `test/join-requests.test.ts` ("done when": not before the account is verified, nor for other domains, subdomains or unconfirmed addresses; the owner is told) |
| A domain is verified by a code sent to an address at exactly it, or by the caller's own confirmed address there; codes end after 30 minutes, 5 wrong tries, or a newer domain; 5 a day | `test/domain-verification.test.ts` |
| A new domain ends domain verification; other changes keep it | `test/domain-verification.test.ts` |
| Asking to join needs a confirmed email; one pending request per account, 10 in all, 7 days after a rejection | `test/join-requests.test.ts` |
| The owner and admins approve with a role below their own, or reject; both sides are emailed | `test/join-requests.test.ts` |
| Joining another way closes pending requests and invitations | `test/join-requests.test.ts` |
| Only agencies have clients; leads and above manage them; names unique in any case; at most 500 | `test/clients.test.ts` |
| The pipeline template starts as the defaults; owners and admins set stages within the rules or go back | `test/pipeline-template.test.ts` |

### Milestone 15, team

Merged into `master` on 29 December 2026 after CI passed on the branch with all 238 tests. The "done when" test held: an owner invites a lead hiring manager, who invites a team member (table below).

Decisions for this milestone:

- **A permission map in code** (`lib/account-permissions.ts`) lists what each role may do, such as `members.manage`; routes ask for a permission (`requireAccountPermission`) instead of a rank. Later milestones add their own (jobs, candidates, billing).
- **Members manage only those ranked below them, and give only roles below their own.** The owner manages admins and below; admins manage leads and team members; a lead manages only their own team members (inviting and removing them, not changing roles). Nobody changes their own role. The owner role moves only by transfer.
- **A team member can report to a lead** (`Membership.leadId`): the lead who invited them, or one an admin picks. Only team members have one, and it must be a lead in the same account. If the lead leaves or gets another role, their team members stay, without a lead.
- **Invitations go to an email address, with a role** (and for a team member, perhaps a lead). The link works for 7 days; resending sends the same link and gives it 7 more days. The link is computed from the invitation's id with a server key, as refresh tokens are, so the database holds nothing that could be used as one, and a retried email carries a link that still works. One pending invitation per address per account. Answered and cancelled invitations stay as history (a clean-up job can remove old ones later).
- **An individual's account has no other members**, as it's one person hiring for themselves: invitations to one are refused.
- **Accepting needs a signed-in user with the invited address.** Accepting also confirms that address if it wasn't yet, as the link proves the mailbox is theirs; someone new signs up from the invitation page first. Staff can't join. Someone already in the account gets `409`.
- **Limits against using invitations to send spam:** the inviter's own email must be confirmed; an account has at most 50 pending invitations and sends at most 100 new ones a day; each invitation is sent at most 4 times, 10 minutes apart.
- **Removing a member, or leaving, takes effect at once**, as every request checks the membership. Their invitations are deleted with them. The owner can't leave or be removed: they transfer ownership first. Handing a removed member's jobs to the remover (plan) comes with jobs, in milestone 17.
- **Transferring ownership needs the owner's password.** The member chosen becomes owner and the old owner becomes an admin, in one transaction; the new owner's limit of 5 owned accounts applies. Both are emailed.

| Task | Status | Notes |
| --- | --- | --- |
| 1. The permission map, leads, and the members list | Done | `lib/account-permissions.ts` lists each role's permissions; `requireAccountPermission` replaces `requireAccountRole`, and its `403` says who may ("Only the owner or an admin of the hiring account can do this"). `Membership.leadId` (migration `add_membership_leads`): a check allows it only on team members, a trigger that it's a lead in the same account, and another clears it when the lead gets another role. `GET /v1/accounts/:accountId/members` (any member, paged) in `services/members.service.ts`. `test/members.test.ts`. |
| 2. Sending invitations: send, list, cancel, resend | Done | `Invitation` (migration `add_invitations`; the database checks the role isn't owner, one pending invitation per address, and that the sender and lead are in the account). `POST` and `GET /v1/accounts/:accountId/invitations`, `DELETE …/:invitationId` and `POST …/:invitationId/resend` in `services/invitations.service.ts`, and the `email.invitation` job. Links are `<id>.<HMAC>` (`lib/tokens.ts`). `test/invitations.test.ts`. |
| 3. Answering invitations: see, accept, decline | Done | `GET /v1/invitations/:token` (public), `POST …/accept` and `…/decline` (signed in with the invited address). A link that ended answers `410` saying how. `test/accept-invitation.test.ts`, which also has the "done when" test. |
| 4. Changing roles, removing members, leaving | Done | `PATCH` and `DELETE /v1/accounts/:accountId/members/:memberId` and `POST …/leave` in `services/members.service.ts`. A lower role cancels the pending invitations the member could no longer send. Removing deletes the membership; the database removes their invitations and clears their team's lead. Removing a lead first failed: clearing the lead on their own invitations made the invitation trigger check a sender being deleted, so it now checks only what changes (fixed in `add_invitations` before it reached `master`). `test/manage-members.test.ts`. |
| 5. Transferring ownership | Done | `POST /v1/accounts/:accountId/transfer-ownership` with the owner's password, and the `email.ownership-transferred` job (one email to each side). Transactions now get the same time limits as connections and queries (`lib/db.ts`): Prisma's 2-second default failed requests on the slow local connection. `test/transfer-ownership.test.ts`. |
| 6. Docs, and the "done when" test | Done | The plan's role checks, invitation links and team endpoints say what was built; the README covers teams and the `/invitation` page. Migrations applied to `dev`. |

The "done when" test, and the other team rules with theirs:

| Rule | Tests |
| --- | --- |
| An owner invites a lead hiring manager, who invites a team member | `test/accept-invitation.test.ts` ("done when": both sign in with the invited address and accept; the team member joins the lead's team) |
| Each role has the permissions of the roles below it, and more | `test/members.test.ts` |
| Members invite and manage only those ranked below them; leads only their own team | `test/invitations.test.ts`, `test/manage-members.test.ts` |
| A team member's lead is a lead in the same account, and is cleared when that lead leaves or gets another role | `test/members.test.ts`, `test/invitations.test.ts`, `test/accept-invitation.test.ts` (the database's checks and triggers) |
| Inviting needs a confirmed email; one pending invitation per address; at most 50 pending and 100 a day; individuals have no team | `test/invitations.test.ts` |
| Resending sends the same link, at most 4 times, 10 minutes apart | `test/invitations.test.ts` |
| Only links this server made work, only for the invited address, once, within 7 days | `test/invitations.test.ts`, `test/accept-invitation.test.ts` |
| Accepting confirms the address; staff can't join | `test/accept-invitation.test.ts` |
| Removing a member and leaving end access at once; the owner can do neither | `test/manage-members.test.ts` |
| Transferring ownership needs the password, makes the owner an admin, keeps the 5-account limit and emails both | `test/transfer-ownership.test.ts` |

### Milestone 14, hiring accounts

Merged into `master` on 29 December 2026 after CI passed on the branch with all 223 tests. The "done when" test held: each kind can be created and found (table below).

Decisions for this milestone:

- **One `HiringAccount` table for the three kinds** (`kind`: company, agency or individual), as the plan's data model has. Companies and agencies share a profile: name, website, industry, size, location and about. An individual has a display name, a short bio (up to 500 characters) and an area, and no website or logo, as their listings show only a first name and area (scope).
- **The creator becomes the owner**, through a `Membership` row (role: owner, admin, lead hiring manager or team member); the database allows one owner per account. Milestone 15 adds the other members and the permission map. Until then routes check roles by rank (`requireAccountRole`): the profile and logo need an owner or admin. An account the caller isn't in answers `404`, as the plan says, so ids can't be used to probe.
- **Anyone signed in can create hiring accounts, up to 5 that they own**; staff can't, as their accounts are separate. A confirmed email isn't needed yet: posting a job checks it (milestone 19).
- **The website gives the account a domain**, for lookup now and domain verification in milestone 16: `https://www.acme.ng/about` gives `acme.ng`. A website on a shared platform (Instagram, Facebook, LinkedIn, Linktree, free site builders, email providers) is kept as a link but gives no domain, as the domain isn't the company's.
- **Lookup** (`GET /v1/accounts/lookup?q=`) finds companies and agencies by part of the name or by domain (a website or work email address works as the query): at most 10, domain matches first. It shows only what a listing would: name, kind, domain, location, verification and logo. Individuals never appear in it.
- **Logos** are PNG, JPEG or WebP files up to 2 MB, recognised from their contents (not SVG, which can carry scripts), and stored as the account's `Document`s. `GET /v1/accounts/:accountId/logo` is public and redirects to a 5-minute link, so pages can put a stable address in `<img>`. Accounts give it as `logoUrl`, with a version so a new logo isn't hidden by caches. The server doesn't resize images (that would need an image package); the frontend resizes before uploading.
- **`GET /v1/accounts` lists the caller's hiring accounts** with their role in each, rather than adding them to `GET /v1/me`, which sign-in also returns: every sign-in would pay for the query.
- Verification (`unverified`, `domain`, `admin`) and status (`active`, `suspended`, `blocked`, `closed`) columns come now, with their defaults; milestones 16 and 36 change them. Slugs for public pages come with those pages (milestone 20).

| Task | Status | Notes |
| --- | --- | --- |
| 1. Hiring accounts and owners: create, list yours, read one | Done | `HiringAccount` and `Membership` (migration `add_hiring_accounts`; the database checks each field, that individuals have no website, company details or logo, and one owner per account). `POST /v1/accounts`, `GET /v1/accounts` and `GET /v1/accounts/:accountId` in `services/accounts.service.ts`; `middleware/account.ts` (`requireAccountRole`). `lib/domains.ts` turns websites into domains and knows the shared platforms. `test/accounts.test.ts`, `test/domains.test.ts`. |
| 2. Updating the profile | Done | `PATCH /v1/accounts/:accountId` for owners and admins: only the fields sent change, `null` clears an optional one, and a new website brings its domain. The body is checked against the account's kind once the account is loaded, so an individual can't set company fields. Tests in `test/accounts.test.ts`. |
| 3. Logos | Done | `PUT` and `DELETE /v1/accounts/:accountId/logo` (owners and admins; the role is checked before the file is read) and the public `GET`, which redirects to a 5-minute link. `lib/file-types.ts` now knows PNG, JPEG and WebP; `documents.store` takes the types, size limit and starting status each use allows, so CVs still refuse images, and so does resume parsing. Replacing a logo deletes the old file. `test/account-logos.test.ts`. |
| 4. Lookup by name or domain | Done | `GET /v1/accounts/lookup?q=` for any signed-in user. `domainInQuery` in `lib/domains.ts` reads a domain from an email address, website or bare domain. Accounts at that domain come first (verified ones first), then names containing the query or the domain's first part (3 letters or more). Only active companies and agencies, at most 10. Prisma passes `%` and `_` to LIKE as wildcards, so the service escapes them. `test/account-lookup.test.ts`. |
| 5. Docs, and the "done when" test | Done | The plan's hiring account endpoints say what was built (`GET /accounts` instead of memberships in `GET /me`, the logo's public address, how lookup ranks), and the README covers `/v1/accounts`. Migration applied to `dev`. |

The "done when" test, and the other hiring account rules with theirs:

| Rule | Tests |
| --- | --- |
| Each kind can be created and found | `test/account-lookup.test.ts` ("done when": companies and agencies through lookup, an individual among its owner's accounts), `test/accounts.test.ts` (each kind created, with its creator as owner) |
| Each kind keeps to its own profile | `test/accounts.test.ts` (the request's checks, and the database's: individuals have no website, company details or logo) |
| One owner per account, at most 5 owned per person, none by staff | `test/accounts.test.ts` |
| Only owners and admins change the profile and logo | `test/accounts.test.ts`, `test/account-logos.test.ts` |
| Someone else's account answers 404 | `test/accounts.test.ts`, `test/account-logos.test.ts` |
| A website gives a domain, except on shared platforms | `test/domains.test.ts`, `test/accounts.test.ts` |
| Logos are PNG, JPEG or WebP up to 2 MB, recognised from their contents; the old one is deleted | `test/account-logos.test.ts`, `test/file-types.test.ts` |
| CVs and resume parsing still refuse images | `test/resume.test.ts` |
| Lookup: domain matches first, only active companies and agencies, at most 10, wildcards taken literally | `test/account-lookup.test.ts` |

### Milestone 13, staff

Merged into `master` on 29 December 2026 after CI passed on the branch with all 203 tests. The "done when" test held: a permission check blocks a staff member without the permission (table below). Along the way, test files stopped deleting each other's staff roles (they run at once in CI), and CI's failed-test annotations gained the first line of each error.

Decisions for this milestone:

- **Staff are `User` rows with `kind` = `staff`**, as the schema already allows, each with a `StaffProfile` holding their role. A staff account is separate from any member account, so it can't also hire or apply for jobs.
- **Permissions are names kept in code** (`lib/permissions.ts`), such as `users.manage`. A `StaffRole` row is a named list of them, so super admins can make roles without a code change (the role and staff endpoints come with the admin tools, milestone 35). A super admin has every permission, and only super admins manage staff.
- **`requireStaff("users.manage")`** guards each `/v1/admin` route: a member gets `403`, and so does a staff member without the permission. It reads the staff profile and role on every admin request, so a role change works at once.
- **Two-step verification is required for staff.** A new staff member's first sign-in needs only the password, and that session can't use `/v1/admin` (`403` with a new code, `TWO_STEP_REQUIRED`) until they turn two-step on at `/v1/me/two-step`. From then on every sign-in needs a code, and they can't turn it off.
- **Staff sessions last 12 hours from sign-in**; refreshing doesn't extend them.
- **The audit log** (`AuditLog`) records each staff action: who did it, what, to which record, why, and from which IP address. It's written in the same transaction as the change, so neither happens without the other. The table refuses updates and deletes (a database trigger), so a bug can't rewrite it. Super admins read it at `GET /v1/admin/audit-log`.
- **The first super admin comes from a script**, `npm run staff:super-admin`, run on a machine that can reach the database. It asks for the password without showing it, applies the usual password rules, and writes to the audit log.
- **The first staff tool resets a locked-out user's two-step** (`POST /v1/admin/users/:userId/reset-two-step`, permission `users.manage`): milestone 12 left no way back for someone who loses both the phone and the recovery codes. It needs a reason, ends the user's sessions and emails them. Only a super admin can reset a staff member's.

| Task | Status | Notes |
| --- | --- | --- |
| 1. Staff tables, permissions and `requireStaff` | Done | `StaffRole` and `StaffProfile` (migration `add_staff`; the database checks permission names' shape, and that everyone who isn't a super admin has a role). `lib/permissions.ts` lists the 13 permissions the plan's admin endpoints need. `middleware/staff.ts` (`requireStaff`) and `services/staff.service.ts`. `GET /v1/admin/me` (your role and permissions, for the admin console) and `GET /v1/admin/permissions` (super admins). New error code `TWO_STEP_REQUIRED`. `test/staff.test.ts`, with a `test/staff.ts` helper that makes staff users. |
| 2. Staff sign-in: required two-step, 12-hour sessions | Done | Sign-in no longer refuses staff. With two-step on, it answers with a challenge as for anyone; without it, the session can only turn it on. `sessionExpiry` takes the user's kind: 12 hours for staff, kept at each refresh. The refresh cookie now lasts until the session's end instead of a fixed 30 days. `test/staff-sign-in.test.ts`; the staff case left `test/auth.test.ts`. |
| 3. The audit log, and resetting a user's two-step | Done | `AuditLog` (migration `add_audit_log`): who (not a foreign key, so records outlive accounts), the action, the target, the reason, details and the IP address. A trigger refuses updates, deletes and `TRUNCATE`. `services/audit.service.ts` lists the actions and gives the write to put in the change's transaction. `POST /v1/admin/users/:userId/reset-two-step` (`services/admin-users.service.ts`) needs a reason; it deletes the secret, recovery codes, challenges and sessions, and queues a new `reset` two-step email. `test/reset-two-step.test.ts`. |
| 4. Reading the audit log | Done | `GET /v1/admin/audit-log` (super admins): newest first, paged, filtered by `actorId`, `action` or `targetId`, each entry naming its actor as their account is now (or `null` once it's gone). The action list moved to `lib/audit-actions.ts`, beside the permissions. The target index is now on `targetId` alone, as ids are unique across tables. `test/audit-log.test.ts`. |
| 5. The super admin script | Done | `npm run staff:super-admin -- <email> "<name>"` (`scripts/create-super-admin.ts`) asks for the password twice without showing it, or reads two piped lines. `services/super-admin.service.ts` applies the sign-up rules for the address, name and password, refuses an address that has any account, and creates the user, profile and audit entry (`staff.create-super-admin`, no actor) in one transaction. `auditData` lets interactive transactions write audit entries. `test/super-admin.test.ts` also runs the script itself. |
| 6. Docs, and the "done when" test | Done | The plan's staff, permission and audit log rules say what was built; the README covers the script and `/v1/admin`. Migrations applied to `dev`. |

The "done when" test, and the other staff rules with theirs:

| Rule | Tests |
| --- | --- |
| A permission check blocks a staff member without the permission | `test/staff.test.ts` (`requireStaff` with and without each permission, super admin only routes), `test/reset-two-step.test.ts` (a real route, refused without `users.manage`) |
| Members aren't staff, even with a staff profile | `test/staff.test.ts` |
| Two-step required for staff | `test/staff.test.ts` and `test/staff-sign-in.test.ts` (admin routes closed until it's on, then a code at every sign-in) |
| Staff sessions last 12 hours | `test/staff-sign-in.test.ts` (refreshing doesn't extend them; the cookie ends with the session) |
| Roles and permissions, read at each request | `test/staff.test.ts` (unknown names ignored, a change works at once, the database's checks) |
| The audit log | `test/reset-two-step.test.ts` (who, what, whom, why and where; no changes, deletes or emptying; entries outlive accounts), `test/audit-log.test.ts` (super admins only, newest first, filters, paging) |
| Resetting a user's two-step | `test/reset-two-step.test.ts` (a reason, signed out everywhere, an email, a staff member's needs a super admin, never your own) |
| The super admin script | `test/super-admin.test.ts` (a new address only, the sign-up rules, the audit entry, the script run with piped passwords) |

### Milestone 12, two-step verification

Merged into `master` on 29 December 2026 after CI passed on the branch with all 184 tests. The "done when" test held: signing in with an authenticator code and with a recovery code are tested (table below). Two fixes came with it: the worker no longer waits 2 seconds between queued jobs (a backlog of sign-up emails made the worker test time out in CI), and CI names each failed test in an annotation, which can be read without signing in to GitHub.

Decisions for this milestone:

- **Authenticator app codes (TOTP), written with Node's `crypto`** instead of the `otplib` package the plan named: the standard (RFC 6238) is about 40 lines, and the project adds no packages it can do without. Codes are the usual 6 digits every 30 seconds; one step either side is accepted for a slow phone clock, and a code that worked once never works again.
- **The secret is encrypted** with AES-256-GCM under a new required setting, `ENCRYPTION_KEY` (32 random bytes, base64), not a key derived from `JWT_SECRET`: changing `JWT_SECRET` signs everyone out, which is fine, but it mustn't also break every authenticator. Each value is tied to its user, so one copied to another row won't decrypt.
- **Turning it on needs the password and a code from the app.** Without the password, someone holding a stolen session could turn it on with their own phone and lock the owner out. Setup returns the secret and the `otpauth://` link for the QR code, which the frontend draws. Turning it on returns 10 recovery codes, once.
- **Recovery codes** are 10 characters each (shown as `xxxxx-xxxxx`), work once, and are stored as HMACs under a key derived from `ENCRYPTION_KEY`, so a copy of the database alone can't be used to guess them. Making new ones needs a code and replaces all the old ones.
- **Sign-in with two-step on** answers the right password with a challenge instead of tokens: a single-use token that lasts 5 minutes and allows 5 wrong codes. `POST /v1/auth/sign-in/two-step` finishes with a code or a recovery code. Wrong codes also count as failed sign-ins for the email, so the lockout stops anyone trying codes across many challenges. The device cookie and the new-device email come after the second step.
- **Turning it off needs the password and a code** (or a recovery code, for someone who lost the phone). Staff can't turn it off (milestone 13 makes it required for them).
- **Security emails** go when two-step is turned on or off, when new recovery codes are made, and when a recovery code is used to sign in (saying how many are left).
- `GET /v1/me` gains `twoStepEnabled`; `GET /v1/me/two-step` shows whether it's on, since when, and how many recovery codes are left.

| Task | Status | Notes |
| --- | --- | --- |
| 1. Authenticator codes and encryption | Done | `lib/totp.ts` (checked against RFC 6238's and RFC 4648's published examples) and `lib/encryption.ts` (AES-256-GCM, each value tied to a context; `derivedKey` for HMAC keys). `ENCRYPTION_KEY` is required; CI and `.env.test.example` have throwaway values. `test/totp.test.ts`. |
| 2. Setting up and turning on two-step, with recovery codes | Done | `GET /v1/me/two-step`, `POST /v1/me/two-step/setup` and `/enable`, in `services/two-step.service.ts`. The secret and the last used step are columns on `User` (sign-in already loads that row); codes go in `RecoveryCode` (migration `add_two_step`), made by `lib/recovery-codes.ts`. One job, `email.two-step`, carries which change it was. `fieldError` moved to `lib/http.ts` for both services. `test/two-step.test.ts`. |
| 3. Sign-in with an authenticator code | Done | With two-step on, a right password answers `202` with a challenge (`SignInChallenge`, migration `add_sign_in_challenges`); `POST /v1/auth/sign-in/two-step` finishes with a code. Failures are only cleared once a sign-in finishes, so each new challenge doesn't reset the lockout. `queueEmail` moved to `lib/queue.ts`, as the two-step and sign-in services now use each other. `test/two-step-sign-in.test.ts`. |
| 4. Recovery codes: signing in with one, making new ones; turning two-step off | Done | The second sign-in step takes `code` or `recoveryCode` (exactly one); using a recovery code deletes it and emails the owner with how many are left. `POST /v1/me/two-step/recovery-codes` (a code from the app) and `/disable` (the password and a code or a recovery code; `403` for staff). Turning off also deletes pending challenges. Tests in `test/two-step-sign-in.test.ts` and `test/two-step.test.ts`. |
| 5. Docs, and the "done when" tests | Done | The plan's two-step rule says what was built; the README covers `ENCRYPTION_KEY` and the two-step sign-in. Migrations applied to `dev`. |

The "done when" tests, and the other two-step rules with theirs:

| Rule | Tests |
| --- | --- |
| Signing in with an authenticator code | `test/two-step-sign-in.test.ts` (a challenge instead of tokens, the code finishes it, the challenge and the code each work once, the device cookie and new-device email after the second step) |
| Signing in with a recovery code | `test/two-step-sign-in.test.ts` (case, spaces and dashes ignored, each works once, the owner told how many are left, exactly one of code and recovery code) |
| Wrong codes and the lockout | `test/two-step-sign-in.test.ts` (5 per challenge, each a failed sign-in, the count kept until a sign-in finishes, expired challenges) |
| Codes | `test/totp.test.ts` (RFC 6238's examples, one step either side, never twice) |
| Turning on, new codes, turning off | `test/two-step.test.ts` (password and code needed, 10 codes stored as hashes, old codes replaced, a recovery code can turn it off, staff can't, an email for each) |
| Encrypted secrets | `test/totp.test.ts` (tied to their context, tamper-proof, `ENCRYPTION_KEY` required) |

### Milestone 11, account changes

Merged into `master` on 29 December 2026 after CI passed on the branch with all 168 tests. The "done when" test held: each account change sends the right security email in tests (table below).

Decisions for this milestone:

- **The device list** (`GET /v1/me/sessions`) shows each signed-in session: a short description such as "Chrome on Windows" (worked out from the browser's user agent, without a package), the IP address, when it signed in and when it was last used, and which one is this device. Any of them can be signed out (`DELETE /v1/me/sessions/:sessionId`), and `POST /v1/auth/sign-out-everywhere` ends them all, this one included.
- **A sign-in from a new device emails the owner**, with the device, IP address and time (West Africa Time). A browser is recognised by a random device cookie set at sign-in (`httpOnly`, sent only to the sign-in endpoint, kept for a year); the server keeps its hash for each account in a `KnownDevice` table. An account's very first device isn't announced, so signing in after sign-up sends nothing.
- **Changing the email needs the password.** A link goes to the new address and works for 24 hours; the address changes only when it's opened, and counts as confirmed. If the new address already has an account, it gets a notice instead of a link, and the answer is the same, so this can't be used to find out who has an account.
- **The old address gets a notice with an undo link for 7 days**, but only if it was confirmed: an unconfirmed address may be someone else's (a typo at sign-up), and an undo link would hand them the account. Undoing puts the old address back, signs out every device and sends a confirmation; the owner then sets a new password with "Forgot password". The change itself keeps everyone signed in.
- **Change-email links reuse `EmailToken`**, with two new purposes and a `newEmail` column. `email` stays the address the account had when the link was made, so a link stops working if the address changes meanwhile, as all links do.
- **Notification settings** are per topic, for email (`{ "email": { ... } }`, leaving room for SMS and in-app later): application updates, new applicants, interview reminders (all on by default) and product news (off until chosen, as marketing needs consent). They're stored in a `NotificationSettings` table, one row per user, made at the first change. No email uses them yet: each is checked by the milestone that sends it. Security emails aren't a topic, so they can't be turned off.

| Task | Status | Notes |
| --- | --- | --- |
| 1. Device list, signing out one device, signing out everywhere | Done | `GET /v1/me/sessions` (the first list endpoint, so `pageBody` joins the list helpers in `lib/pagination.ts`), `DELETE /v1/me/sessions/:sessionId` (someone else's session is a `404`) and `POST /v1/auth/sign-out-everywhere`. `lib/user-agent.ts` names the browser and system. `test/devices.test.ts`. |
| 2. Email for a sign-in from a new device | Done | `services/known-devices.service.ts` and the `KnownDevice` table (migration `add_known_devices`), keyed by account and the device cookie's hash. Job `email.new-sign-in` carries the user and session ids and the time; the email names the device, IP address and time in West Africa Time, and still goes if that session has ended. `test/new-device.test.ts`. |
| 3. Change email: the link to the new address, and confirming it | Done | `POST /v1/me/change-email` (password and new address; at most one email a minute per account, and one notice an hour to an address that has an account) and `POST /v1/me/change-email/confirm` (public, as the link may be opened on another device). Migration `add_email_change`. Jobs `email.change-email` and `email.email-taken`. Confirming checks the new address is still free before using the link, so a `409` there leaves the user's other links working. `test/change-email.test.ts`. |
| 4. Undo an email change from the old address | Done | Confirming a change queues `email.email-changed` when the old address was confirmed; the worker makes the undo link (tied to the new address, so it dies if the address changes again) and emails it there. `POST /v1/me/change-email/undo` (public) puts the old address back, confirms it, signs out every device and queues `email.email-change-undone`, which tells the owner to set a new password. Like confirming, it checks the address is free before using the link. Tests in `test/change-email.test.ts`. |
| 5. Notification settings | Done | `GET` and `PATCH /v1/me/notification-settings` (`PATCH`, as only the topics sent change, like `PATCH /v1/me`). `services/notification-settings.service.ts` and the `NotificationSettings` table (migration `add_notification_settings`). The service's copy of the defaults is checked against the table's in `test/notification-settings.test.ts`. |
| 6. Docs, and each change matched to its security email test | Done | The plan's "Account security rules" say what was built (table below). Migrations applied to `dev`. |

Each account change, the security email it sends, and the tests that check it:

| Change | Security email | Tests |
| --- | --- | --- |
| Sign-in from a new device | To the owner, naming the device, IP address and time | `test/new-device.test.ts` (the first device and a known browser send nothing, a new one is announced, a malformed or another account's cookie counts as new, the email's content) |
| Asking to change the email | A link to the new address, or a notice to its owner if it has an account (the same answer either way) | `test/change-email.test.ts` (password needed, one link a minute, the notice instead of a link, the 24-hour link) |
| Confirming the change | A notice with a 7-day undo link to the old address, only if it was confirmed | `test/change-email.test.ts` |
| Undoing the change | A confirmation to the restored address, saying to set a new password | `test/change-email.test.ts` (every device signed out, the address confirmed, a taken or moved address refused) |
| Changing or resetting the password | A confirmation (milestone 10) | `test/change-password.test.ts`, `test/reset-password.test.ts` |
| A sign-in lock | To the owner (milestone 10) | `test/sign-in-throttle.test.ts` |
| Signing out a device, or everywhere | None: it's done from a signed-in device, and signs nobody in | `test/devices.test.ts` |
| Notification settings | None: they don't touch security | `test/notification-settings.test.ts` |

### Milestone 10, passwords

Merged into `master` on 29 December 2026 after CI passed on the branch with all 151 tests. The "done when" test held: every password rule in "Account security rules" has a passing test (table below).

| Task | Status | Notes |
| --- | --- | --- |
| 1. Password rules | Done | Have I Been Pwned's range API (fails open after 3 seconds) and the email's name, in `services/passwords.service.ts`, for sign-up, reset and change. |
| 2. Turnstile on sign-up | Done | `lib/captcha.ts`; `CAPTCHA_DRIVER` is required; fails closed with `503`. |
| 3. Forgot and reset password | Done | Same answer for any address; 1-hour single-use links; a reset ends every session, confirms the address and sends a confirmation. |
| 4. Change password | Done | `POST /v1/me/change-password`; a wrong current password is a `400` on that field; other devices are signed out. |
| 5. Sign-in lockout | Done | `SignInThrottle`: per email (5 free, then growing waits, a 15-minute lock and an email to the owner at 10) and per IP address (20 free, a lock at 50). |
| 6. Docs | Done | The plan's rules say exactly what was built. Migrations applied to `dev`. |

Each password rule in "Account security rules" and the tests that check it:

| Rule | Tests |
| --- | --- |
| Passwords | `test/passwords.test.ts` (breached passwords, the email's name, Have I Been Pwned down), `test/reset-password.test.ts` and `test/change-password.test.ts` (the same rules at reset and change) |
| Forgot password | `test/reset-password.test.ts` (same answer, one email a minute, the 1-hour single-use link, a refused password keeps the link, every session ends, the address is confirmed), `test/captcha.test.ts` (CAPTCHA), `test/worker.test.ts` (end to end), `test/sign-in-throttle.test.ts` (ends a lock) |
| Change password | `test/change-password.test.ts` (current password needed, a `400` not a `401`, must differ, other devices signed out, confirmation queued) |
| Failed sign-ins | `test/sign-in-throttle.test.ts` (5 free, growing waits, a 15-minute lock with the owner emailed, unknown emails alike, IP limits, counts starting again) |
| CAPTCHA | `test/captcha.test.ts` (sign-up and forgot-password, fails closed, required setting) |

### Milestone 9, email sending and verification

Merged into `master` on 28 December 2026 after CI passed on the branch with all 123 tests. The "done when" test held: verification works end to end with a fake email provider (`test/worker.test.ts`).

| Task | Status | Notes |
| --- | --- | --- |
| 1. Email sender | Done | `lib/email.ts`: Resend through `fetch`, plus `log` and `memory` drivers; `EMAIL_DRIVER` is required. |
| 2. Email templates | Done | `src/emails/`: plain text and HTML, everything escaped; the first emails don't use the name, which whoever signed up typed. |
| 3. `EmailToken` table | Done | Single-use link tokens, stored as hashes, tied to the address they were sent to. |
| 4. Email jobs | Done | The worker sends; jobs carry only the user's id. Sign-up queues the verification link, or a notice to the owner of a used address (once an hour). |
| 5. Verify and resend | Done | `POST /v1/auth/verify-email` and `/verify-email/resend` (once a minute), tested end to end with the worker and a fake Resend. |
| 6. Docs | Done | Plan, README and settings examples. |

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
