# Hiring accounts and teams

Hiring mode is built around hiring accounts: a company, an agency or an individual hiring for themselves. Roles and what each may do are in [01-product-overview.md](01-product-overview.md#roles-in-a-hiring-account). Every endpoint here needs a signed-in user; the details are in the [API reference](api-reference.md#hiring-accounts).

## The account switcher

`GET /v1/accounts` returns every account the person is in, oldest first, as `{ data: [HiringAccount] }`, each with **`role`**: their role in it. Use it to:

- show "Create a hiring account" when the list is empty;
- let people with several accounts switch between them (remember the last one, such as in `localStorage`);
- decide which buttons to show, from `role` and the table of permissions.

Put the current account's id in hiring-mode URLs, such as `/accounts/{accountId}/team`, so links can be shared between teammates and the page knows which account it's in. A `404` from any `/v1/accounts/{accountId}/...` call means the person isn't (or is no longer) in that account: go back to the switcher.

## Creating an account

**Before creating a company or agency, check it doesn't exist.** A person who works at Acme should join Acme's account, not make a second one.

1. Ask for the company's name, website or their work email, and call `GET /v1/accounts/lookup?q=...` (2 characters or more).
2. It returns up to 10 active companies and agencies, best first: accounts at the domain of a website or email first (verified ones first), then names containing the query. Each has `name`, `kind`, `domain`, `location`, `verification` and `logoUrl`.
3. Show the matches with "Ask to join" (see [join requests](#join-requests)), and below them "Create a new account".

Then `POST /v1/accounts` with `kind` and its fields:

| Kind | Fields |
| --- | --- |
| `company`, `agency` | `name` (required), `website`, `industry`, `size` (`"1-10"`, `"11-50"`, `"51-200"`, `"201-500"`, `"501-1000"`, `"1001+"`), `location`, `about` (up to 5,000 characters) |
| `individual` | `name` (required: listings show only the first word), `location`, `about` (up to 500) |

- The creator becomes the **owner**. Nobody can own more than 5 accounts (`409`). Staff can't create one.
- `website` can be typed loosely (`acme.ng`, `www.acme.ng/about`): the API normalises it (`https://www.acme.ng/about`) and sets `domain` (`acme.ng`). A website on a shared platform such as Instagram is kept, but gives no domain.

## The account's profile

- `GET /v1/accounts/{accountId}`: any member.
- `PATCH /v1/accounts/{accountId}`: the owner and admins, with only the fields that change. The kind can't change. Individuals can set only `name`, `location` and `about`.
- **A new website on another domain ends domain verification**: warn before saving if `verification` is `"domain"`. Other changes keep it.

### Logo

- `PUT /v1/accounts/{accountId}/logo`: the owner and admins of a company or agency, as `multipart/form-data` with the file in `logo`. PNG, JPEG or WebP, up to 2 MB, checked by content. Resize in the browser first: a logo shows small.
- `DELETE /v1/accounts/{accountId}/logo` removes it.
- Show it with `logoUrl` (a public path on the API) in `<img>`. With no logo, show the account's initials.

## Domain verification

For a company or agency whose website is on its own domain. It earns the verified badge, ranks the account first in lookup, and lets colleagues with a work email at the domain join without approval. The owner and admins do it.

1. Show the domain (`account.domain`) and ask for an address at exactly it: `hr@acme.ng` for `acme.ng`, not `hr@mail.acme.ng`.
2. `POST /v1/accounts/{accountId}/domain-verification` with `{ "email" }`. The answer is one of:
   - `{ "status": "verified", "account": {...} }`: the address was the person's own, already confirmed, so the account is verified at once. Done.
   - `{ "status": "code_sent", "email", "expiresAt" }`: a 6-digit code is on its way to that address.
3. Ask for the code, and send `POST /v1/accounts/{accountId}/domain-verification/confirm` with `{ "code" }`. `200` returns the account, now `verification: "domain"`.

| Answer | Show |
| --- | --- |
| `400` on `email` | "Use an address at {domain}" |
| `400` on `code` | The message: wrong, expired (after 30 minutes), or wrong 5 times. For the last two, offer "Send a new code" |
| `409` | The message: an individual's account, no website on its own domain, already verified, no code asked for, or the website changed since |
| `429` | One code a minute, and 5 a day: show the wait |

## Members

`GET /v1/accounts/{accountId}/members` (any member; paged) returns members with `id` (the **membership** id), `userId`, `name`, `email`, `role`, `leadId` and `joinedAt`.

Show each member's role, and for team members their lead (match `leadId` to another member's `id`). Show the actions the person may take on each member: only on members ranked below them, and for a lead, only on their own team members.

| Action | Call | Notes |
| --- | --- | --- |
| Change role | `PATCH …/members/{memberId}` with `role` | A role below your own. Lowering someone cancels invitations they could no longer send. A lead made a team member passes the jobs they lead to you. Someone made an admin leaves every job's team: they see every job now |
| Change lead | `PATCH …/members/{memberId}` with `leadId` (or `null`) | Team members only; the lead must be a lead hiring manager in the account. A lead can only hand their own team member to another lead |
| Remove | `DELETE …/members/{memberId}` | They lose access at once. Their team members stay, without a lead; the jobs they lead pass to you, and they leave every job's team |
| Leave | `POST …/leave` | Anyone but the owner, who must transfer ownership first (`409`). The jobs a lead leads pass to the owner |
| Transfer ownership | `POST …/transfer-ownership` with `memberId` and `password` | The owner only. The other member becomes owner, the old owner an admin; both are emailed. `409` if that person owns 5 accounts already |

Ask for confirmation before removing, leaving and transferring.

## Invitations

Owners, admins and leads invite people by email.

- `POST /v1/accounts/{accountId}/invitations` with `email`, `role` (below your own) and, for a team member, optionally `leadId`. A lead invites only team members, who join the lead's own team.
- Needs a **confirmed email** (`403` otherwise: show the message and the "send the link again" option).
- Limits: one pending invitation per address (`409`: resend that one instead), at most 50 pending and 100 a day per account. Individuals' accounts can't invite anyone.
- `409` also if someone with that address is already a member.

`GET /v1/accounts/{accountId}/invitations` lists them (paged, filter with `?status=pending`). Leads see only their own. Each has `email`, `role`, `invitedBy.name`, `status` (`pending`, `accepted`, `declined`, `cancelled`), `sendCount`, `lastSentAt` and `expiresAt`.

- **An expired invitation is still `pending`**: compare `expiresAt` with now, and show "Expired" instead of "Pending".
- "Resend": `POST …/invitations/{invitationId}/resend`. The same link, 7 more days, also after it expired. At most 4 emails, 10 minutes apart.
- "Cancel": `DELETE …/invitations/{invitationId}`.

The person invited answers on the [invitation page](05-email-link-pages.md#invitation).

## Join requests

### Asking to join

From lookup, a signed-in person with a **confirmed email** asks to join a company or agency: `POST /v1/accounts/{accountId}/join-requests` with an optional `message` (up to 500 characters: "who you are and why").

- `201` with `status: "approved"`: their confirmed email is at the account's verified domain, so they joined at once as a team member. Take them into the account.
- `201` with `status: "pending"`: the owner and admins are emailed. Show "We've asked {account.name}. You'll get an email when they answer."
- `409`: the message says why: already a member, already asked (wait or withdraw), 10 requests waiting already, or turned down less than 7 days ago (with the date they can ask again).
- `404`: not a company or agency that can be joined (individuals' accounts, closed or suspended ones).

`GET /v1/join-requests` lists the person's own requests (paged, `?status=` to filter), each with the `account` (`name`, `kind`, `logoUrl`), `status`, `role` once approved, and dates. `DELETE /v1/join-requests/{requestId}` withdraws a pending one.

Statuses: `pending`, `approved`, `rejected`, and `cancelled` (withdrawn, or they joined another way, such as by accepting an invitation).

### Answering (the owner and admins)

- `GET /v1/accounts/{accountId}/join-requests?status=pending`: who asked (`user.name`, `user.email`), their `message`, and when. Put a count on the team page's "Requests" tab.
- "Approve": `POST …/join-requests/{requestId}/approve` with optional `role` (below your own; team member if left out) and `leadId`. They join at once and are emailed; pending invitations to their address in this account are cancelled.
- "Reject": `POST …/join-requests/{requestId}/reject`. They're emailed and can ask again 7 days later.
- `409`: answered or withdrawn already (refresh the list), or they're a member already.

Remind reviewers to approve only people they know: the email address is confirmed, but the name and message are whatever the person typed.

## Agency clients

Only agencies have clients: the companies they hire for. Jobs will name one (or none), and listings show the client's name, or "Confidential client" when it's marked confidential.

- `GET /v1/accounts/{accountId}/clients`: any member. All of them at once (at most 500), sorted by name: `{ data: [...] }`.
- `POST …/clients`, `PATCH …/clients/{clientId}`, `DELETE …/clients/{clientId}`: the owner, admins and leads.
- Fields: `name` (required, unique within the agency in any case), `website`, `industry`, `about` (up to 2,000 characters), `confidential` (true or false).
- `409`: another client has that name, the account isn't an agency, or it has 500 clients. Deleting a client that jobs name is a `409` too: the message says how many; change those jobs' client first.

## The pipeline template

The stages new jobs start with. Each job gets its own copy when it's created, which it then changes as it needs ([09-jobs.md](09-jobs.md#stages)), so changing the template never changes existing jobs.

- `GET /v1/accounts/{accountId}/pipeline-template`: any member. Returns `{ stages: [{ name, type }], isDefault }`.
- `PUT …/pipeline-template` with `{ stages }`: the owner and admins.
- `DELETE …/pipeline-template`: back to the defaults.

The defaults: Applied, AI screened, Shortlisted, Assessment, Interview, Offer, Hired, Rejected, Withdrawn.

Each stage has a `name` (1 to 40 characters, unique in any case) and a `type`, which decides what job seekers see and how reports count it, whatever the name: `applied`, `screening`, `shortlisted`, `assessment`, `interview`, `offer`, `hired`, `rejected`, `withdrawn`, `other`.

The rules, so the editor can enforce them as people drag stages around:

- The first stage is the only `applied` one.
- The last three are `hired`, `rejected` and `withdrawn`, in any order, once each; those types appear nowhere else.
- Between them, any number of the other types (`interview` can repeat, for rounds).
- At least 4 stages, at most 20.

A good editor fixes the first and last three in place and lets people add, rename, reorder and remove the stages between. Errors point at the stage: `stages.2.name` is the third stage's name.
