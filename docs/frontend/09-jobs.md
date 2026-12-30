# Jobs

A hiring account's jobs. Today they're drafts: created, listed, edited and deleted. Publishing, screening questions, stages and the job's team come next ([08-roadmap.md](08-roadmap.md)). Every endpoint is in the [API reference](api-reference.md#jobs).

## Who does what

| | Owner | Admin | Lead hiring manager | Team member |
| --- | --- | --- | --- | --- |
| Create a job | ✓ | ✓ | ✓ (they lead it) | |
| See and edit jobs | Every job | Every job | The jobs they lead | None yet: the jobs they're put on, from milestone 18 |
| Choose or change a job's lead | ✓ | ✓ | | |
| Delete a draft | ✓ | ✓ | Their own | |

Each job has a **lead** who runs it. A job a person can't see answers `404`, as if it didn't exist. Show "Post a job" only to the owner, admins and leads.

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

`GET /v1/accounts/{accountId}/jobs` returns a page of [`JobSummary`](api-reference.md#schema-jobsummary), newest first: the short fields a list needs, without the description and requirements. Filters: `?status=draft`, `?leadId=` (a membership id, such as "my jobs" for an admin), `?clientId=`. Paging as everywhere ([03-api-conventions.md](03-api-conventions.md#lists-and-paging)).

`GET …/jobs/{jobId}` returns every field.

## Editing

`PATCH …/jobs/{jobId}` with only the fields that change.

- `null` clears an optional field, such as `categoryId` or `deadline`.
- **A list replaces the old one**: send the whole list (`[]` empties it), not just the new item.
- Changing `workArrangement` to `on_site` clears the remote limits, and changing `applyMode` away from `external` clears `externalUrl`, unless the request sends them too.
- The owner and admins can hand the job to another lead with `leadId`. The old lead stops seeing it.

Two people editing the same job at once: the last save wins, field by field. Reload the job after saving (the response is the saved job) rather than keeping the form's copy.

## Deleting

`DELETE …/jobs/{jobId}` deletes a draft (`204`). Other jobs answer `409`: once published they're closed instead (milestone 19), so their applications stay. Ask for confirmation first.

## When a lead leaves

A job always has a lead, so a lead's jobs pass on automatically:

- **Removed:** to whoever removed them.
- **Made a team member:** to whoever changed the role.
- **Left:** to the owner.

The API doesn't tell anyone yet (notifications come in milestone 26). After removing or changing someone, refresh the jobs list, and consider saying "Their jobs are now yours: hand them to another lead from each job's page."

A client that jobs name can't be deleted: the `409` says how many jobs name it.
