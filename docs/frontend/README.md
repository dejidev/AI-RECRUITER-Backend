# Frontend guide

Everything a new web frontend needs to work with the AI Recruiter API. It's written for building the frontend from scratch: what the product is, how to connect, how sign-in works, every endpoint, the pages emails link to, and what the API adds next.

The backend is the source of truth. If something here disagrees with the live API docs at `/v1/docs/`, the live docs are right and this folder needs fixing.

## Read in this order

| File | What's in it |
| --- | --- |
| [01-product-overview.md](01-product-overview.md) | Who uses the product, the two modes, the kinds of hiring account, roles and what each may do |
| [02-setup-and-connecting.md](02-setup-and-connecting.md) | Running the API locally, CORS and cookies, the CAPTCHA, generating a typed client |
| [03-api-conventions.md](03-api-conventions.md) | Requests and responses, errors and how to show them, paging, ids, dates, rate limits, uploads |
| [04-authentication.md](04-authentication.md) | Tokens and the refresh cookie, signing up, in and out, two-step verification, sessions, account settings |
| [05-email-link-pages.md](05-email-link-pages.md) | The pages that emails link to, and what each one does |
| [06-hiring-accounts-and-teams.md](06-hiring-accounts-and-teams.md) | Hiring accounts, members and roles, invitations, join requests, domain verification, agency clients, the pipeline template |
| [07-screens-and-flows.md](07-screens-and-flows.md) | A suggested page map, and the main journeys through it |
| [08-roadmap.md](08-roadmap.md) | What the API adds next, milestone by milestone, so screens can be planned ahead |
| [09-jobs.md](09-jobs.md) | Job drafts: the job form and its lists, who sees and edits what, editing, deleting, stages, screening questions and the job's team |
| [api-reference.md](api-reference.md) | Every endpoint: parameters, body fields, responses and errors (generated from the code) |

## What the API does today

- **Identity:** sign-up with email confirmation, sign-in with optional two-step verification, password reset, email and password changes, signed-in devices, notification settings.
- **Hiring accounts:** companies, agencies and individuals; profiles and logos; finding an existing company; domain verification.
- **Teams:** members with four roles, invitations, join requests (approved automatically for a work email at a verified company), leaving and transferring ownership.
- **For agencies:** their client list. **For every account:** the pipeline template, the stages new jobs start with.
- **Jobs:** drafts with every field, each with its own stages, screening questions and team; publishing (at once, or after staff review), pausing, closing, duplicating and expiry; the lists of categories, Nigerian states and cities, and skill names for the job form.
- **Staff basics:** the staff role and permissions, the audit log, the job review queue.

The public job board, job seeker profiles, applying, the hiring pipeline, AI screening, interviews and billing come next, in that order. [08-roadmap.md](08-roadmap.md) lists them.

## Keeping this folder current

- `api-reference.md` is generated. After changing endpoints, run `npm run docs:api` in the backend and commit the result.
- The other files are written by hand. Update them in the same change as the behaviour they describe.

## Using it from the frontend's repository

Copy the folder into the frontend repository, or read it here on GitHub. When working with an AI coding assistant, give it this README, the guide for the area at hand (such as [04-authentication.md](04-authentication.md)) and the matching section of [api-reference.md](api-reference.md), rather than everything at once.
