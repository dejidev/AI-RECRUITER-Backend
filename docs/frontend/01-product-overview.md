# Product overview

**AI Recruiter is a free job board for Nigeria, with a paid AI hiring tool for recruiters.** Companies, agencies and individuals post jobs and run their hiring for free. Job seekers never pay for the basics. Revenue comes from recruiters' subscriptions for AI screening, and later an optional paid "how well do I match?" check for seekers. Nigeria first (naira, Nigerian states and cities, West Africa Time), built to grow across Africa.

The full product scope is in [../SCOPE.md](../SCOPE.md). This page covers what shapes the frontend.

## Who uses it

| Who | What they do | Frontend |
| --- | --- | --- |
| Job seekers | Build a profile, search jobs, apply, track applications | The public site and seeker mode |
| Hiring accounts (companies, agencies, individuals) | Post jobs, run the pipeline, interview, import CVs | Hiring mode |
| Platform staff | Verify companies, moderate jobs, handle reports and billing | A separate admin console |

## One account, two modes

Everyone signs up the same way, with one account per email address. An account can have a job seeker profile, memberships in hiring accounts, or both, and the frontend lets people **switch between seeker mode and hiring mode**, as LinkedIn and Upwork do. Nothing in the API is tied to a mode: the mode is a frontend choice of which screens to show.

- A new user has no hiring accounts. Offer both paths after sign-up: "I'm looking for a job" and "I'm hiring".
- `GET /v1/accounts` lists the hiring accounts a person is in, with their role in each. Someone in several needs an **account switcher** in hiring mode.
- **Staff accounts are separate** (`user.kind` is `"staff"`). They can't have a seeker profile or join a hiring account, and use the admin console, not the main app.

## Kinds of hiring account

| Kind | For | Profile | What job listings will show |
| --- | --- | --- | --- |
| `company` | A business hiring for itself | Name, logo, website, industry, size, location, about | The company's name and its verification badge |
| `agency` | Recruiters hiring for clients | Like a company, plus a list of clients | The client's name, or "Confidential client" |
| `individual` | A person hiring for personal needs: a nanny, driver, tutor or artisan | Display name, short bio, area | First name and area only |

An individual's account is for them alone: it has no logo, no website and no other members. A company or agency gets a **domain** from its website (`https://www.acme.ng/about` gives `acme.ng`), unless the website is on a shared platform such as Instagram.

**Verification** (`unverified`, `domain` or `admin`) shows the account is who it says it is. An owner or admin verifies the domain with a code sent to an address there; staff can verify accounts too (later). Verified accounts get a badge, rank first when people search for their company, and let people with a work email at the domain join without approval.

## Roles in a hiring account

Each member has one role. Higher roles can do everything lower ones can, and more.

| Role (`role` in the API) | In short |
| --- | --- |
| Owner (`owner`) | Everything, including billing and transferring ownership. Exactly one per account. |
| Admin (`admin`) | The account's profile, members, join requests and all jobs. |
| Lead hiring manager (`lead_hiring_manager`) | Posts and runs their own jobs; invites team members to their own team and manages them. |
| Team member (`team_member`) | Reviews, rates and interviews candidates on the jobs they're put on. Can't post jobs. |

What each role may do today:

| Action | Owner | Admin | Lead | Team member |
| --- | --- | --- | --- | --- |
| See the account and its members | ✓ | ✓ | ✓ | ✓ |
| See agency clients and the pipeline template | ✓ | ✓ | ✓ | ✓ |
| Invite people, and manage members ranked below them | ✓ | ✓ | Only team members, to their own team | |
| Manage agency clients | ✓ | ✓ | ✓ | |
| Create jobs, and see and edit the ones they lead, with their stages, screening questions and team | ✓ | ✓ | ✓ | |
| Be put on a job's team, to see it without editing it | | | ✓ | ✓ |
| See and edit every job, and hand a job to another lead | ✓ | ✓ | | |
| Edit the profile and logo, verify the domain | ✓ | ✓ | | |
| Review join requests | ✓ | ✓ | | |
| Change the pipeline template | ✓ | ✓ | | |
| Transfer ownership | ✓ | | | |
| Leave the account | Must transfer first | ✓ | ✓ | ✓ |

Two rules apply everywhere: **people manage only those ranked below them, and give only roles below their own.** Nobody changes their own role. A team member can report to a lead (`leadId`).

Hide or disable what someone's role can't do, but the API checks every request anyway: a `403` says which roles may do it ("Only the owner or an admin of the hiring account can do this"), which is fine to show as it is.

## Job seekers (coming soon)

The seeker side arrives in milestones 21 and 22 (see [08-roadmap.md](08-roadmap.md)). Plan for:

- A profile (headline, experience, education, skills, preferences), several resumes, and an "open to work" switch.
- Search with filters for location, remote, job type, level, salary, date posted and verified employers only.
- One-click apply with the saved profile or a resume, plus each job's screening questions.
- **Simplified statuses**, never the recruiter's own stage names or notes: Submitted → In review → Interviewing → Offer, or Not selected / Withdrawn.

## What people pay for

| Feature | Job seekers | Hiring accounts |
| --- | --- | --- |
| Profile, search, applying, tracking | Free | |
| Posting jobs, the pipeline, interviews, CV import | | Free |
| AI screening and ranking | | Subscription, after a free trial |
| "How well do I match?" check | Paid | |

## Local details to get right

- **Money:** naira (`NGN`) by default, and each job has its own currency. Format as `₦250,000`.
- **Time:** the API sends UTC; show West Africa Time (`Africa/Lagos`, UTC+1, no daylight saving) unless the person chooses otherwise.
- **Phones:** stored in international format, such as `+2348012345678`.
- **Networks:** many users are on slow, metered mobile data. Keep pages light, show progress, and let failed requests be retried.
