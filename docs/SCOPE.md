# AI Recruiter: product scope

Version 1 · December 2026 · Agreed scope before technical planning. The technical plan is in [TECHNICAL_PLAN.md](TECHNICAL_PLAN.md).

**A free job board for Nigeria, with a paid AI hiring tool for recruiters.**

Companies, agencies and individuals post jobs for free and run their hiring pipeline for free. Job seekers never pay for the basics. Revenue comes from recruiter subscriptions for AI screening, plus an optional paid match check for job seekers. Nigeria first, built to expand across Africa.

| Who | Pays | Gets |
| --- | --- | --- |
| Job seekers | Free | Build a profile, search and apply with one click, track applications. Optional paid check: "How well do I match this job?" |
| Hiring accounts | Free to post | Companies, agencies and individuals. Post jobs, run the pipeline, schedule interviews, import CVs from anywhere. |
| AI screening | Subscription | AI reads and scores every resume against the job and explains why. Free trial of a set number of screenings, then a monthly plan. |
| Platform staff | Internal | Super admin and staff roles. Verify companies, moderate jobs, merge duplicates, handle reports and billing. |

## Decisions made

| Topic | Decision |
| --- | --- |
| Product | Two-sided platform: a public job board plus a hiring tool (applicant tracking) for recruiters. |
| Who pays | Recruiters pay a subscription for AI screening. Posting and the manual pipeline are free. Job seekers are free; the job seeker match check is a separate paid feature. |
| Free trial | A set number of free AI screenings once an account is verified, with no card required. One trial per verified company, email and phone number. |
| Market | Nigeria first: naira, Nigerian states and cities, Paystack, Nigeria Data Protection Act 2023. Data model ready for other African countries. |
| Applying | Job seekers need an account to apply, so recruiters can contact them later. |
| External jobs | A job can link to another site instead of collecting applications on the platform. |
| Bring your own CVs | Recruiters can import CVs from anywhere into a job's pipeline and use the platform with or without AI. |
| Accounts | One account per person. It can have a job seeker profile, membership in hiring accounts, or both. Staff accounts are separate. |
| Hiring accounts | Three kinds: company, agency (hiring for clients) and individual (personal hiring, such as a nanny or driver). Each has several members. |
| Hiring team roles | Owner, Admin, Lead hiring manager, Team member. Lead hiring managers invite and manage their own team. |
| Staff | Super admin plus staff roles built from permissions. Super admin can do everything and manages staff. |
| Match check for job seekers | A separate analysis with improvement tips, not the recruiter's score. |
| Applying without a CV | Allowed when the recruiter switches it on for a job. |
| Imported candidates | They get an email inviting them to create an account, with a data protection notice and an opt-out. |
| Interviews | Scheduling, done the way the hiring manager chooses for each interview stage. |
| AI decisions | The AI ranks and explains. It never rejects anyone automatically; a person makes every decision. |
| Not now | Identity (NIN) checks for individual hirers. SMS and WhatsApp are reviewed later. |

## Accounts and roles

One login system. What a person can do depends on the profiles and memberships attached to their account, and every API endpoint checks it.

### Everyone

- Sign up with email and password; Google and LinkedIn sign-in come later.
- Email verification, required before posting a job or applying.
- Forgot password, change password, change email, two-step verification (optional), signed-in device list. Full rules in the technical plan.
- Short-lived access tokens with refresh tokens.
- Account status: active, suspended or banned.
- Switch between job seeker mode and hiring mode, the way LinkedIn and Upwork work.

### Platform staff

- Separate staff accounts that can't have a job seeker profile or join a hiring account.
- Nobody can sign up as staff. The first super admin is created with a script, and super admins invite other staff.
- Two-step verification with an authenticator app is required.
- Every staff action is logged.

### Hiring accounts

| Kind | For | Profile | On job listings |
| --- | --- | --- | --- |
| Company | A business hiring for itself | Name, logo, website, industry, size, location, about | Company name and verification badge |
| Agency | Recruiters hiring for clients | Agency profile, plus optional client details for each job | Client's name, or "Confidential client" |
| Individual | A person hiring for personal needs: nanny, driver, tutor, personal assistant, artisan | Display name, short bio, area | First name and area only; contact details stay private |

### Roles inside a hiring account

| Role | Can do |
| --- | --- |
| Owner | Everything, including billing, the account profile and members. Can transfer ownership. |
| Admin | Manage members and all jobs. |
| Lead hiring manager | Post and run their own jobs. Invite team members, add them to jobs and manage them. |
| Team member | Review, rate and interview candidates on the jobs they're assigned to. Can't post jobs. |

- People join by invitation, or by asking to join, which an owner or admin approves.
- Someone whose verified work email matches a verified company's domain can be approved automatically.

### Staff roles

Roles are made of permissions, so new roles can be created later without code changes. Built-in roles:

| Role | Responsible for |
| --- | --- |
| Super admin | Everything any staff member can do, plus managing staff and their roles, and platform settings. |
| Admin | Users and hiring accounts: verification, merges, blocks, suspensions. |
| Moderator | The job review queue and user reports. |
| Support | Helping users with their accounts; mostly read-only access. |
| Finance | Subscriptions, payments and refunds. |

## Business model

Free where it builds the marketplace, paid where the AI costs money.

| Feature | Job seekers | Hiring accounts |
| --- | --- | --- |
| Profile, search, applying, tracking | Free | |
| Posting jobs, the pipeline, interviews, CV import | | Free |
| AI screening and ranking | | Subscription, after a free trial |
| "How well do I match?" check | Paid, per check or as a seeker plan | |

- **Plans** are based on how many resumes the AI screens per month, priced in naira and billed through Paystack.
- **Trial:** a set number of free screenings, starting at about 25, given once the account is verified. A count matches the real cost better than a time limit, because the AI costs money per resume, not per day.
- **Usage tracking:** every AI call is counted against the account's plan, and the admin console shows AI spend.
- **Other revenue ideas**, not yet decided: featured jobs, searching job seeker profiles, extra team seats.

### AI cost per resume (estimate)

Reading a 2–3 page resume and scoring it against a job with explanations. Estimates from Claude's published prices; real costs will be measured with real resumes.

| Model | Per resume | Per $25 | With Batch API |
| --- | --- | --- | --- |
| Claude Opus 5.5 | ~$0.08 | ~300 | ~600 |
| Claude Sonnet 5.5 | ~$0.04 | ~600 | ~1,200 |
| Claude Haiku 5.5 | ~$0.002 | ~12,000 | ~25,000 |

> The existing $25 of Claude credit covers building and testing, plus roughly 10 trial recruiters at 25 screenings each on Opus 5.5. A trial open to the public needs paying customers or a cheaper model. Set a monthly spending limit in the Claude Console.

## Job seekers

### Profile

- Headline, location, contact details, links (portfolio, GitHub, LinkedIn).
- Experience, education and skills.
- Several resumes, with one marked as the default.
- Job preferences: roles, places, salary, remote, and an "open to work" switch.
- A complete profile can be used instead of a CV, for jobs that allow it.
- Later: the AI fills in the profile from an uploaded resume, and the seeker reviews it.

### Privacy

- Control whether recruiters can find the profile, once profile search exists.
- Download all their data, or delete the account and its data.

### Finding and applying

- Keyword search, with filters for location, remote, job type, level, salary, date posted and verified employers only.
- One-click apply with the saved profile and resume, plus the job's screening questions.
- External jobs send the seeker to the employer's own site.
- Saved jobs. Later: email alerts for new matching jobs.

### Tracking applications

Job seekers see simplified statuses, never the recruiter's internal stages or notes:

Submitted → In review → Interviewing → Offer, or Not selected / Withdrawn.

### Paid match check

A separate analysis for the job seeker: how well they match the job, what's missing, and how to improve their application. It is not the recruiter's score, which keeps the scoring hard to game.

## Job posting

### Fields

- **Basics:** title, category, employment type (full-time, part-time, contract, internship, temporary), work arrangement (on-site, remote, hybrid), locations, and any remote limits by country or time zone.
- **Level:** seniority from intern to executive, and minimum years of experience.
- **Description:** overview, responsibilities, and requirements split into must-have and nice-to-have, which the AI scores against. Skills as tags, education, certifications and languages.
- **Pay:** minimum and maximum, currency (naira by default), pay period, whether to show the salary, and benefits.
- **Applications:** deadline, number of openings, required documents, whether a profile can replace a CV, visa sponsorship and relocation.
- **Screening questions:** yes/no, multiple choice or short text. Any of them can be a dealbreaker.
- **Pipeline:** the job's hiring stages and how each interview stage is scheduled.
- **Team:** which team members work on the job.

### How a job is published

- **On-platform:** applications come into the pipeline.
- **External link:** seekers apply on another site, and these applications skip the pipeline.
- **Private:** not listed publicly, used only to track candidates the recruiter brings in.

### Lifecycle

Draft → Pending review → Published → Paused → Closed / Expired / Filled.

- Jobs from unverified or individual posters go to the review queue first.
- Jobs close automatically at their deadline. Recruiters can duplicate or repost a job.
- Each job shows its view and application counts.

### Later

- AI writes a full description from a few bullet points, suggests skills and flags biased wording.
- Google for Jobs markup and readable job URLs, for free search traffic.

## Hiring pipeline and AI

The core product. It works without AI, and the AI makes it faster.

### Stages

Default stages for every job: Applied → AI screened → Shortlisted → Assessment → Interview (any number of rounds) → Offer → Hired, plus Rejected and Withdrawn.

- Recruiters can add, rename, reorder and remove stages for each job.
- Each stage keeps a fixed type (screening, interview, offer and so on), so analytics and the seekers' simplified statuses still work with custom stages.
- Full history: who moved each candidate, when and why. Rejections need a reason.

### AI screening (subscription)

- Reads each resume into structured data: experience, education, skills.
- Scores it from 0 to 100 against the job, broken down by must-haves, skills, experience and education.
- Lists strengths and gaps, and writes a one-paragraph summary.
- Includes the answers to dealbreaker questions.
- Ranks candidates. It never rejects anyone automatically.
- Records which AI model and inputs produced each score, for audits.
- Scores profile-only applications too, from the profile.
- Later: interview questions tailored to each candidate, and a blind screening mode that hides names and photos.

### Bringing in candidates

- Applications from the job board.
- CV import: upload many CVs at once, or a zip file, from email, other job sites or a folder.
- Imported candidates belong only to that hiring account and never appear publicly.
- They get an email saying which recruiter added them, inviting them to create an account, with a data protection notice and an opt-out.

### Working with candidates

- Move or reject several candidates at once.
- Notes, tags and star ratings, visible only to the hiring team.
- Search and filter applicants by score, stage, skills and experience.
- Download the original resume.
- Later: email templates for each stage, such as an interview invite or a rejection.

### Analytics

- Hiring funnel and conversion between stages, per job.
- Time to hire and time in each stage.
- Where applicants come from, and how AI scores are spread.

## Interview scheduling

Each interview stage is scheduled the way the hiring manager chooses.

| Mode | How it works | Phase |
| --- | --- | --- |
| Fixed time | The hiring manager sets the time. The candidate confirms or asks for another. | MVP |
| Pick a slot | The hiring manager offers several times, and the candidate chooses one. | MVP |
| Availability link | The candidate books any open time in the hiring manager's availability. | V2 |

- Assign interviewers from the hiring team.
- Online meeting link or physical venue.
- Reschedule and cancel, with email reminders to everyone.
- Time zones, with West Africa Time as the default.
- Each interviewer fills in a scorecard, which is attached to the interview.
- Later: syncing with Google Calendar and Outlook.

## Trust and safety

Scam jobs are the biggest risk to a free job board, especially "pay a registration fee" scams.

### Verification badges

- **Unverified:** new accounts.
- **Domain verified:** the poster's email matches the company's website domain.
- **Admin verified:** checked by platform staff.

No identity (NIN) checks for individual hirers for now. They can be added if scams become a problem.

### Protections

- Review queue for jobs from unverified posters, individual hirers and domestic jobs.
- Automatic check of every job for scam phrases, such as fees or payment requests.
- A "Report job" button for job seekers.
- Posting limits for new accounts.
- CAPTCHA at sign-up, and rate limits on the API.
- Phone number verification for hiring accounts (on hold until an SMS provider is chosen).

## Admin console

- Dashboard: sign-ups, jobs, applications, subscriptions and growth.
- Users: view, suspend, ban and verify.
- Hiring accounts: verify, **merge** duplicates (moving jobs, members and candidates across), block, mark as separate companies, transfer ownership and suspend.
- Review queues: verification requests, jobs waiting for review, flagged jobs and user reports. Every removal needs a reason, which is sent to the poster.
- Staff: invite staff, assign roles and create new roles from permissions.
- Billing: subscriptions, payments, refunds and trial use.
- AI usage and cost, overall and per hiring account.
- Site settings: job categories, the skills list and locations.
- A log of every staff action.

## Market and compliance

### Nigeria first, Africa-ready

- Naira by default. Each job has its own currency.
- Nigerian states and cities for locations. Countries use standard codes, so adding a country is a settings change.
- Paystack for payments. It also works in Ghana, Kenya and South Africa.
- Phone numbers stored in international format.
- Job categories cover domestic and blue-collar work as well as office roles.

### Rules to follow

- **Nigeria Data Protection Act 2023:** consent recorded when a seeker applies, retention periods for candidate data, and data download and deletion on request.
- **Imported candidates:** told who added them, with an opt-out.
- **AI in hiring:** places such as New York City and the EU regulate automated hiring tools. Keeping a person in every decision and recording why each score was given meets the core of those rules, and makes expansion easier later.

## Foundations

- Background jobs for AI screening, emails, closing jobs at their deadline and job alerts. Uploads return immediately, and scoring runs with retries.
- Resume and logo files in object storage, not in the database, with virus scanning and secure download links.
- Notifications in the app and by email, built so SMS or WhatsApp can be added later.
- Postgres on Neon, already set up.
- A redesigned API documented with OpenAPI. The old frontend's conventions no longer apply, because the frontend is being rebuilt.
- Tests in CI, structured logging and error tracking.

## Roadmap

### MVP: a working two-sided product with paid AI screening

- Accounts, verification, full account security, staff accounts with two-step verification
- Hiring accounts of all three kinds, with team roles and invitations
- Full job posting, screening questions, external and private jobs, review queue
- Job seeker profiles, search, one-click and profile-only applying, tracking, saved jobs
- Pipeline with custom stages, notes, ratings and bulk actions
- AI screening with ranking and explanations
- CV import with invitation emails
- Interview scheduling (fixed time, pick a slot) with scorecards
- Subscriptions and free trial through Paystack
- Admin console, moderation, merges, staff roles, audit log
- Email and in-app notifications, basic analytics
- Data protection basics and the foundations above

### V2: growth and polish

- Paid match check for job seekers
- Email alerts for new jobs
- Stage email templates
- Availability-link scheduling
- AI job description writer and biased-wording check
- AI interview questions and blind screening
- Resume-to-profile autofill for job seekers
- Google for Jobs markup
- Google and LinkedIn sign-in
- Deeper analytics
- SMS or WhatsApp, if a provider is in place

### V3: scale and expansion

- Talent pool of past applicants
- Recruiters searching job seeker profiles
- Google Calendar and Outlook sync
- Other African countries
- Identity checks, if scams require them
- Further paid features, such as featured jobs

## Still to decide

| Item | Notes |
| --- | --- |
| Plan prices and quotas | Naira prices and monthly screening limits for each plan. |
| Trial size | About 25 screenings is the starting proposal. |
| AI model | Start on Claude Opus 5.5, then test cheaper models on the same real resumes and switch only if the quality holds. |
| Match check price | Per check or a monthly seeker plan, and how much. |
| Data retention | How long candidate data from closed jobs and imported CVs is kept (6 months proposed). |
| SMS and WhatsApp | Reviewed later, depending on getting a provider such as Termii. |
| Profile autofill cost | Reading a seeker's resume to fill in their profile costs money, but job seekers don't pay. Decide whether the platform absorbs it. |
