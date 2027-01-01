# Jobs

A hiring account's jobs: written as drafts, each with its own stages, screening questions and team, then published, paused, closed or left to expire ([A job's life](#a-jobs-life)). The public job board comes next ([08-roadmap.md](08-roadmap.md)). Every endpoint is in the [API reference](api-reference.md#jobs).

## Who does what

| | Owner | Admin | Lead hiring manager | Team member |
| --- | --- | --- | --- | --- |
| Create a job | ✓ | ✓ | ✓ (they lead it) | |
| See jobs | Every job | Every job | The jobs they lead, and the jobs whose team they're on | The jobs whose team they're on |
| Edit a job, its stages, questions and team | Every job | Every job | The jobs they lead | |
| Choose or change a job's lead | ✓ | ✓ | | |
| Delete a draft | ✓ | ✓ | Their own | |
| Publish, withdraw, pause, resume, close, duplicate | Every job | Every job | The jobs they lead | |

Each job has a **lead** who runs it, and can have a **team** who work on it without leading it ([below](#the-jobs-team)). A job a person can't see answers `404`, as if it didn't exist. One they see but don't edit (they're on its team) answers `403` to any change, so hide the edit controls: every job and job summary has `canEdit`, `true` when the caller may change it. Show "Post a job" only to the owner, admins and leads.

## The lists for the form

Three public lists, cached for an hour (with an `ETag`), so the browser's own cache handles them: fetch them when the form opens.

- **Categories:** `GET /v1/meta/categories` returns `{ data: [{ id, name }] }`, by name with "Other" last. A select or searchable list. Send the `id` as `categoryId`.
- **Locations:** `GET /v1/meta/locations` returns every state, each with its `cities`:

  ```json
  { "data": [{ "id": "NG-LA", "countryCode": "NG", "name": "Lagos", "cities": [{ "id": "NG-LA-ikeja", "name": "Ikeja" }] }] }
  ```

  A good picker: choose a state, then optionally a city or area in it. A state on its own means anywhere in that state. A job has up to 10 locations, sent as `locationIds`.
- **Skills:** `GET /v1/meta/skills` returns about 200 names to suggest while typing. Filter them in the browser. Skills are free tags: let people add a name that isn't in the list.

## Creating a draft

`POST /v1/accounts/{accountId}/jobs`. **Only `title` is required**, so the form can save as people go: create the draft once there's a title, then send each step's fields with `PATCH` (below). A long form on a phone shouldn't lose work to a dropped connection.

A suggested order for the steps:

| Step | Fields |
| --- | --- |
| Basics | `title`, `categoryId`, `employmentType`, `workArrangement`, `locationIds`, and for remote or hybrid jobs `remoteCountries` and `remoteTimeZones`. For agencies, `clientId` |
| The role | `seniority`, `minYearsExperience`, `description`, `responsibilities` |
| Requirements | `mustHaves`, `niceToHaves`, `skills`, `educationLevel`, `certifications`, `languages` |
| Pay and benefits | `payMin`, `payMax`, `currency`, `payPeriod`, `showPay`, `benefits` |
| Applying | `deadline`, `openings`, `applyMode`, `externalUrl`, `coverLetter`, `profileInsteadOfCv`, `visaSponsorship`, `relocationSupport` |
| Lead (owner and admins) | `leadId`: a lead hiring manager's membership id, or leave it out to lead it yourself. List the choices from the members list (`role` `lead_hiring_manager`) |

The response is the whole job ([`Job`](api-reference.md#schema-job)), with `lead`, `client`, `category` and `locations` given by name as well as id.

### Fields and limits

| Field | What to send |
| --- | --- |
| `title` | 1 to 120 characters |
| `description` | Plain text up to 10,000 characters; line breaks are kept. Show it with `white-space: pre-line` |
| `responsibilities`, `mustHaves`, `niceToHaves` | Lists of points, up to 30, 20 and 20, each up to 300 characters. AI screening (milestone 29) weighs must-haves most, so encourage short, checkable points |
| `skills` | Up to 30 tags of up to 50 characters, unique in any case |
| `certifications`, `languages`, `benefits` | Up to 20, 10 and 20 items, unique in any case |
| `minYearsExperience` | 0 to 50 |
| `payMin`, `payMax` | Whole units of `currency` (₦250,000 is `250000`), up to one billion; `payMin` no more than `payMax` |
| `currency` | ISO 4217, `NGN` unless set |
| `deadline` | A date, `YYYY-MM-DD`, from today in Nigeria to a year ahead. The last day to apply |
| `openings` | 1 to 1,000; 1 unless set |
| `remoteCountries` | Country codes such as `NG` and `GH`; empty means anywhere |
| `remoteTimeZones` | IANA names such as `Africa/Lagos`; empty means any |
| `externalUrl` | An `https://` address, only with `applyMode` `external` |

Defaults when left out: lists empty, `currency` `NGN`, `showPay` `true`, `openings` 1, `coverLetter` `optional`, `profileInsteadOfCv` `true`, `visaSponsorship` and `relocationSupport` `false`, `applyMode` `on_platform`.

### Rules that involve two fields

Enforce these in the form, so people don't meet them as errors:

- Remote limits (`remoteCountries`, `remoteTimeZones`) only for `remote` or `hybrid` jobs. Hide them otherwise.
- `externalUrl` only with `applyMode` `external`. Show the field only then.
- `payMin` no more than `payMax`.

### Errors

A `400` names the field in `details`, with list items by position: `locationIds.1` is the second location, `skills.2` the third skill. Show each message next to its input ([03-api-conventions.md](03-api-conventions.md#showing-errors-on-forms)). A `403` means a lead tried to name another lead.

## Labels

The API sends codes; show words. Suggested labels:

| Field | Codes and labels |
| --- | --- |
| `employmentType` | `full_time` Full-time, `part_time` Part-time, `contract` Contract, `internship` Internship, `temporary` Temporary |
| `workArrangement` | `on_site` On-site, `remote` Remote, `hybrid` Hybrid |
| `seniority` | `intern` Intern, `entry` Entry level, `mid` Mid level, `senior` Senior, `lead` Lead, `manager` Manager, `director` Director, `executive` Executive |
| `educationLevel` | `none` No minimum, `secondary` SSCE / WAEC / NECO, `vocational` Trade certificate, `diploma` OND / NCE, `bachelors` BSc / BA / HND, `masters` Master's, `doctorate` PhD |
| `payPeriod` | `hour` per hour, `day` per day, `week` per week, `month` per month, `year` per year |
| `applyMode` | `on_platform` Apply on AI Recruiter, `external` Apply on our website, `private` Not listed |
| `coverLetter` | `not_asked` Not asked, `optional` Optional, `required` Required |
| `status` | `draft` Draft, `pending_review` In review, `published` Live, `paused` Paused, `closed` Closed, `expired` Expired |

## Showing a job

- **Pay:** format with `Intl.NumberFormat("en-NG", { style: "currency", currency, maximumFractionDigits: 0 })`, such as "₦250,000 – ₦350,000 per month". When `showPay` is `false`, the team still sees it; public listings (milestone 20) won't.
- **Locations:** a city shows with its state ("Ikeja, Lagos"), a state on its own ("Lagos"). They arrive sorted by state, then city.
- **Deadline:** a date, not a moment. Don't pass `"2027-01-31"` to `new Date()`, which reads it as midnight UTC and can show the day before; split it into year, month and day, or format it with `timeZone: "UTC"`.
- **A confidential client:** in hiring mode show the name with a "Confidential" badge; public listings will say "Confidential client".

## Listing

`GET /v1/accounts/{accountId}/jobs` returns a page of [`JobSummary`](api-reference.md#schema-jobsummary), newest first: the short fields a list needs, without the description and requirements. Filters: `?status=` (`draft`, `pending_review`, `published`, `paused`, `closed` or `expired`), `?leadId=` (a membership id, such as "my jobs" for an admin), `?clientId=`. Paging as everywhere ([03-api-conventions.md](03-api-conventions.md#lists-and-paging)).

`GET …/jobs/{jobId}` returns every field.

## Editing

`PATCH …/jobs/{jobId}` with only the fields that change.

- `null` clears an optional field, such as `categoryId` or `deadline`.
- **A list replaces the old one**: send the whole list (`[]` empties it), not just the new item.
- Changing `workArrangement` to `on_site` clears the remote limits, and changing `applyMode` away from `external` clears `externalUrl`, unless the request sends them too.
- The owner and admins can hand the job to another lead with `leadId`. The old lead stops seeing it, unless they're on its team. A lead on the team who's handed the job leaves the team, since they edit it now.
- Jobs that aren't drafts have a few more rules: [Editing a job that isn't a draft](#editing-a-job-that-isnt-a-draft).

Two people editing the same job at once: the last save wins, field by field. Reload the job after saving (the response is the saved job) rather than keeping the form's copy.

## Deleting

`DELETE …/jobs/{jobId}` deletes a draft (`204`). Other jobs answer `409`: once published they're closed instead, so their applications stay. Ask for confirmation first.

## A job's life

| `status` | Meaning | Suggested label |
| --- | --- | --- |
| `draft` | Being written; only the account sees it | Draft |
| `pending_review` | Waiting for staff to look at it before it goes live | In review |
| `published` | Live: on the job board (from milestone 20) and taking applications | Live |
| `paused` | Taken off the job board for now; keeps its deadline | Paused |
| `closed` | Finished: someone was hired (`closeReason` `filled`) or no one will be (`cancelled`) | Closed |
| `expired` | Finished: its deadline day ended | Expired |

Each change is a `POST` to `…/jobs/{jobId}/` plus the action, for the owner, admins and the job's lead, and answers with the job:

| Action | From | To |
| --- | --- | --- |
| `publish` | `draft` | `published`, or `pending_review` ([below](#publishing)) |
| `withdraw` | `pending_review` | `draft` |
| `pause` | `published` | `paused` |
| `resume` | `paused` | `published` |
| `close`, with `{ "reason": "filled" }` or `"cancelled"` | `published`, `paused` | `closed` |
| `duplicate` | any | a new `draft` (`201`) |

Staff move jobs out of review ([below](#the-review-queue-for-staff)), and the worker expires them. Any other change answers `409 CONFLICT`: refresh the job, as someone may have changed it meanwhile. Closed and expired jobs are finished; duplicate one to post it again.

Buttons that fit each status: Publish and Delete on a draft; Withdraw while in review; Pause and Close while live; Resume and Close while paused; Duplicate ("Post again") on all of them, and the only one on closed and expired jobs. Editing works on everything but closed and expired jobs.

### Publishing

A job needs all of this to be published:

- a `description` of at least 100 characters, a `categoryId`, an `employmentType` and a `workArrangement`;
- at least one location, unless the job is remote;
- an `externalUrl`, if people apply elsewhere (`applyMode` `external`);
- a `deadline` that hasn't passed, if it has one. A job without one gets a deadline 30 days ahead when it goes live.

Anything missing answers `409 JOB_INCOMPLETE`, with a `details` entry per field, all at once. Show them on the job form, as with a `400`. Checking these in the form first is kinder, but the API decides.

The job goes live at once (`published`, with `publishedAt` set), or to staff review first (`pending_review`) when:

- the account isn't verified yet ([domain verification](06-hiring-accounts-and-teams.md#domain-verification)), or is an individual;
- the job is in the Domestic work category;
- its text or screening questions ask applicants for money, such as a "registration fee".

Tell the poster which happened: "Your job is live", or "Our team checks jobs from new accounts before they go live". The API doesn't say why a job went to review, on purpose: don't tell posters that their wording was flagged.

An unverified account can have 5 jobs live or in review at once; the sixth publish answers `409 CONFLICT`. Suggest verifying the account.

### While a job is in review

The poster can still edit it. Staff either approve it, and it goes live, or send it back to draft with a note: `reviewNote` on the job. Show the note prominently on the draft ("Our team asked for changes: …"); it clears when the job is published again. `withdraw` takes a job out of review without waiting. Emails about decisions come in milestone 37; until then, the status on the job's page is how the poster finds out.

### Editing a job that isn't a draft

- **Closed and expired jobs don't change:** edits to their fields, stages and questions answer `409 CONFLICT`. Who's on their team can still change.
- **It must stay complete:** an edit that would leave out something publishing needs answers `409 JOB_INCOMPLETE`, and nothing is saved. A live job can't lose its deadline (`400` on `deadline`).
- **It's checked again:** if an edit to the job's text or questions asks applicants for money, or moves a live job into Domestic work, the job goes back to `pending_review` until staff approve it again. The response shows the new status; say "Your changes will be checked by our team before the job is live again."

### Pausing, closing and expiry

- A paused job keeps its deadline, and still expires. Resuming one whose deadline has passed answers `409 JOB_INCOMPLETE` naming `deadline`: ask for a new one (`PATCH`), then resume.
- Closing asks why: "We hired someone" (`filled`) or "We're not hiring for this any more" (`cancelled`). Ask for confirmation first, since it can't be undone. The job then has `closedAt` and `closeReason`.
- **The deadline is the last day to apply.** Within an hour of it ending (midnight in Lagos), the worker moves live and paused jobs to `expired`, with `closedAt` set to when.

### Duplicating

`POST …/jobs/{jobId}/duplicate` copies a job in any status into a new draft (`201`): every field, its locations, stages, screening questions and team, with the same lead and no deadline. Open the new draft's edit page, so the poster can check it and choose a deadline.

### The review queue for staff

For staff with the `jobs.moderate` permission, under `/v1/admin/jobs`:

- `GET /review-queue?limit=` lists the jobs waiting, oldest first, with their poster (`account`: name, kind, verification, status), lead, category, `submittedAt`, and why each needs a look: `reasons`, any of `unverified`, `individual`, `domestic` and `flagged`. `flaggedPhrases` shows what the scam check matched. `total` is how many are waiting in all.
- `GET /{jobId}` shows any job, with its screening questions and the same extras.
- `POST /{jobId}/approve` puts it live. It answers `409` if the job isn't waiting, its hiring account has been suspended, or its deadline has passed (send it back instead).
- `POST /{jobId}/reject` with `{ "reason": "..." }` sends it back to draft; the poster sees the reason as `reviewNote`.

Both decisions go in the audit log. Show the reasons and matched phrases next to the job's text, so staff can find the problem quickly.

## Stages

Each job has its own stages: a copy of the account's [pipeline template](06-hiring-accounts-and-teams.md#the-pipeline-template) when it's created. Changing the template later doesn't change existing jobs. `GET …/jobs/{jobId}/stages` returns them in order for anyone who can see the job:

```json
{ "data": [{ "id": "…", "name": "Applied", "type": "applied", "scheduling": null }, { "id": "…", "name": "Interview", "type": "interview", "scheduling": "fixed_time" }] }
```

The rules, which the API and the database both keep:

- 4 to 20 stages. `applied` is always first, and `hired`, `rejected` and `withdrawn` always last. These four fixed stages can be renamed, but not moved or deleted.
- Names are 1 to 40 characters, unique within the job in any case.
- A stage's `type` never changes, because what job seekers see and how reports count depend on it. To change one, add a new stage and delete the old.
- Interview stages have a `scheduling` mode: `fixed_time` (the recruiter sets the time; new stages start with it) or `pick_slot` (the candidate picks one of the times offered, from milestone 31). Other stages have `null`.

Changes, for those who edit the job. Each answers the job's stages afterwards (except the delete), so replace the screen's copy with the response:

| Change | Request | Notes |
| --- | --- | --- |
| Add | `POST …/stages` with `name`, `type`, and optionally `scheduling` and `position` | Any type but the four fixed ones. It goes just before hired, rejected and withdrawn unless `position` says where, counting from 0 (1 is straight after applied). `201`; `409` when the job has 20 stages |
| Rename, schedule | `PATCH …/stages/{stageId}` with `name`, `scheduling` or both | `scheduling` only on interview stages |
| Reorder | `PUT …/stages/order` with `stageIds`: every stage once, in the new order | The fixed stages stay where they are, so let people drag only the stages between them |
| Delete | `DELETE …/stages/{stageId}` | `204`. Not a fixed stage (`409`). From milestone 23, deleting a stage with candidates in it asks where to move them |

A `400` names the field: `name` for a name another stage uses, `position`, `scheduling` or `stageIds`. When two people change one job's stages at once, the changes happen one after the other, and each response is the list as it stands.

## Screening questions

Questions applicants answer when they apply (applying arrives in milestone 22). `GET …/jobs/{jobId}/questions` returns `{ data: [...] }` in the order applicants see them; `PUT` with `{ "questions": [...] }` replaces the whole list, up to 10 (`[]` removes them all). Each question:

| Field | What to send |
| --- | --- |
| `prompt` | 1 to 300 characters, unique within the job in any case |
| `type` | `yes_no`, `single_choice` (one of the options), `multiple_choice` (any number of them) or `short_text` (answers up to 500 characters) |
| `required` | `true` unless sent |
| `options` | For the two choice types, 2 to 10, each up to 100 characters, unique in any case. Empty for the others |
| `acceptedAnswers` | A dealbreaker: the answers that pass. Empty for none. Only on required questions, and never on short text. For yes/no, `["yes"]` or `["no"]`; for choices, some of the options but not all. A `multiple_choice` applicant passes by picking at least one |

Applicants who fail a dealbreaker will be rejected automatically once applying arrives (milestone 22), so say so next to the toggle.

**Send each question back with its `id`.** A question sent with an `id` keeps it, and later its answers; one sent without is new; the job's questions left out are deleted. A kept question's `type` can't change (`400` on `questions.N.type`): to change it, send the question without its `id`.

A good editor: a list people can reorder, each question a card with the prompt, type, a required switch, the options, and a "Dealbreaker" switch that shows which answers pass. Save the whole list with one `PUT`, then replace the editor's copy with the response, which gives new questions their ids. A `400` names the field by position, such as `questions.2.acceptedAnswers.0`.

## The job's team

People who work on a job without leading it: team members and other lead hiring managers in the account. They see the job, its stages, questions and team, and find it in their jobs list, but don't edit it (`canEdit` is `false`). The owner and admins see every job already, so they're not put on teams.

- `GET …/jobs/{jobId}/team` returns `{ data: [{ memberId, name, role }] }` by name, for anyone who can see the job.
- `PUT …/jobs/{jobId}/team` with `{ "memberIds": [...] }` replaces it, for those who edit the job: up to 50 membership ids, from the members list (`role` `team_member` or `lead_hiring_manager`, and not the job's lead). A `400` names the id by position, such as `memberIds.2`. A multi-select of the account's members, without the owner, admins and the lead, fits.

People leave a team on their own when they're removed from the account or made an admin, and leave a job's team when they become its lead.

## When a lead leaves

A job always has a lead, so a lead's jobs pass on automatically:

- **Removed:** to whoever removed them.
- **Made a team member:** to whoever changed the role.
- **Left:** to the owner.

The API doesn't tell anyone yet (notifications come in milestone 26). After removing or changing someone, refresh the jobs list, and consider saying "Their jobs are now yours: hand them to another lead from each job's page."

A client that jobs name can't be deleted: the `409` says how many jobs name it.
