# Screens and flows

A suggested page map and the main journeys through it. Only the paths that emails link to are fixed ([05-email-link-pages.md](05-email-link-pages.md)); everything else is a suggestion. Pages marked *later* need endpoints that aren't built yet ([08-roadmap.md](08-roadmap.md)): leave room for them in the navigation, but don't build them yet.

## Page map

### Public

| Path | Page |
| --- | --- |
| `/` | Home: search jobs (*later*), "Post a job for free", sign in / sign up |
| `/jobs`, `/jobs/{slug}` | Job search and a job's page (*later*, milestone 20) |
| `/companies/{slug}` | An employer's page (*later*, milestone 20) |

### Signing in (fixed paths marked ✉)

| Path | Page |
| --- | --- |
| `/sign-up` | Name, email, password, CAPTCHA |
| `/sign-in` ✉ | Email and password; then the code step if two-step is on |
| `/forgot-password` ✉ | Email and CAPTCHA |
| `/reset-password` ✉ | New password, from the emailed link |
| `/verify-email` ✉ | Confirms the address, from the emailed link |
| `/confirm-email-change` ✉, `/undo-email-change` ✉ | From the emailed links |
| `/invitation` ✉ | An invitation to a hiring account |

### After signing in

| Path | Page |
| --- | --- |
| `/welcome` | First visit: "I'm looking for a job" or "I'm hiring" |
| `/settings` | Profile (name, phone) |
| `/settings/security` | Email, password, two-step verification, signed-in devices |
| `/settings/notifications` | Email topics |
| `/join-requests` | The person's own requests to join companies |

### Seeker mode (*later*, milestones 21–22)

Profile and resumes, saved jobs, applications and their statuses.

### Hiring mode

| Path | Page |
| --- | --- |
| `/hiring/start` | No account yet: find the company (lookup), ask to join, or create one |
| `/accounts/{accountId}` | The account's dashboard (jobs and pipeline *later*) |
| `/accounts/{accountId}/team` ✉ | Members, invitations, and join requests (owner and admins) |
| `/accounts/{accountId}/settings` | Profile, logo, domain verification (owner and admins) |
| `/accounts/{accountId}/clients` | Agency clients (agencies only) |
| `/accounts/{accountId}/pipeline` | The pipeline template editor |
| `/accounts/{accountId}/jobs/...` | Jobs, applicants, interviews (*later*, milestones 17–32) |
| `/accounts/{accountId}/billing` | Plan and AI screening credits (*later*, milestones 28–34) |

### Admin console (staff only)

A separate app or a separate section, behind `user.kind === "staff"`. Today: the staff member's role and permissions (`GET /v1/admin/me`), the audit log, resetting a user's two-step verification, and the job review queue ([09-jobs.md](09-jobs.md#the-review-queue-for-staff)). Most staff tools come in milestones 35–37.

## Journeys

### A new user

1. `/sign-up`: `202`, "Check your email".
2. Sign in straight away (sign-up doesn't), so they can carry on while the email arrives.
3. `/welcome`: choose a mode. Show the "confirm your email" banner until `emailVerified` is `true`.
4. They open the email: `/verify-email`, confirm, back to the app.

### Starting in hiring mode

1. `/hiring/start` asks for the company's name, website or their work email, and calls lookup.
2. If their company appears: "Ask to join".
   - With a confirmed work email at a verified company, they're in at once: go to the account.
   - Otherwise the request waits for an owner or admin: show where to follow it (`/join-requests`).
3. If not: "Create a new account", with the kind (company, agency, or "I'm hiring for myself"), then the profile. They become the owner.
4. Suggest next steps on the new account: add a logo, verify the domain, invite the team.

### Inviting a teammate

1. Team page: "Invite", with the email and a role from the ones below the inviter's own (a lead: team member only).
2. The invitation appears as pending, with "Resend" and "Cancel".
3. The person opens `/invitation`, signs in or signs up with that address, and accepts. On the next load of the team page they're a member.

### Answering a join request

1. The owner and admins get an email linking to `/accounts/{accountId}/team`.
2. The "Requests" tab shows who asked and their message.
3. "Approve" with a role (team member by default), or "Reject". The person is emailed either way.

### Verifying the domain

1. Account settings shows the verification status. If unverified and the account has a domain: "Verify {domain}".
2. Ask for an address at the domain. If it's their own confirmed address, it's done at once; otherwise enter the emailed code.
3. The badge appears. From then on, colleagues with a confirmed email at the domain join without approval.

### Turning on two-step verification

1. Security settings: "Turn on two-step verification".
2. Show the QR code (from `otpauthUrl`) and the `secret` for typing in.
3. Ask for the password and a code from the app.
4. Show the 10 recovery codes once, with copy and download, and a "I've saved them" check before closing.

## Every screen's states

Design each screen for all of these, not just the happy one:

- **Loading:** skeletons or a spinner. Requests can take several seconds on mobile networks.
- **Empty:** say what will appear and how to start ("No invitations yet. Invite someone").
- **Error:** the API's `message`, a "Try again" button, and the `requestId` for unexpected errors ([03-api-conventions.md](03-api-conventions.md#errors)).
- **Not allowed:** hide actions the person's role can't take; if the API still answers `403`, show its message.
- **Offline or timed out:** keep what they typed and let them retry.
- **Waiting (`429`):** a countdown from `Retry-After`, then re-enable the button.

## Accessibility and the device

- Most visitors will be on phones: design for small screens first, and test on a slow connection (the browser's "Slow 4G" setting).
- Keep the first page load small; load hiring-mode code only when someone enters hiring mode.
- Label every form field, show errors in text (not only red), make everything work with a keyboard, and keep contrast high.
- Use `autocomplete` attributes (`email`, `current-password`, `new-password`, `one-time-code`) so password managers and SMS code autofill work.
