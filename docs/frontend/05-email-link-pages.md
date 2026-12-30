# Pages that emails link to

The API's emails link to pages on the frontend, at `<FRONTEND_URL><path>`. The frontend must have every page below, at exactly these paths.

**Opening a link must change nothing by itself.** Email scanners open links to check them, so a page that acted on load would use up the link before the person saw it. Each page shows a button ("Confirm my email address"), and the button sends the token to the API. The exception is the invitation page, which only reads on load.

Tokens arrive in the query string (`?token=...`). Read them, then remove them from the address bar (`history.replaceState`) so they don't end up in screenshots or shared links.

## The pages

| Path | Sent when | The page |
| --- | --- | --- |
| `/verify-email?token=` | Someone signs up | Confirms the address |
| `/reset-password?token=` | Someone asks to reset their password | Sets a new password |
| `/confirm-email-change?token=` | Someone changes their email (sent to the new address) | Confirms the new address |
| `/undo-email-change?token=` | An email change went through (sent to the old address) | Puts the old address back |
| `/invitation?token=` | Someone is invited to a hiring account | Shows the invitation, to accept or decline |
| `/accounts/{accountId}/team` | Someone asks to join, or joins by their email's domain (sent to the owner and admins) | The account's team page, with its join requests |
| `/sign-in` | Security notices | The sign-in page |
| `/forgot-password` | Security notices ("If it wasn't you, set a new password") | Asks for an email and sends a reset link |
| `/` | A join request was approved | The app's home |

## `/verify-email`

1. Show "Confirm your email address" and a button.
2. The button sends `POST /v1/auth/verify-email` with `{ "token": "..." }`. No sign-in needed.
3. `204`: "Your email address is confirmed." If they're signed in, reload `/v1/me` so `emailVerified` is `true`; otherwise offer "Sign in".
4. `400 INVALID_TOKEN`: "This link has expired or was already used." If they're signed in, offer "Send a new link" (`POST /v1/auth/verify-email/resend`); otherwise ask them to sign in to get one. Links last 24 hours.

## `/reset-password`

1. A form for the new password, typed twice, with the rules: 10 to 128 characters.
2. Submit sends `POST /v1/auth/reset-password` with `{ "token", "password" }`.
3. `204`: "Your password is changed. You've been signed out of every device." Then the sign-in page.
4. `400 VALIDATION_FAILED` on `password`: the password breaks a rule (such as appearing in a data breach). Show it on the field; the link still works.
5. `400 INVALID_TOKEN`: the link is used or expired (it lasts an hour). Link to `/forgot-password`.

## `/confirm-email-change`

1. "Confirm your new email address" and a button.
2. The button sends `POST /v1/me/change-email/confirm` with `{ "token" }`. No sign-in needed.
3. `204`: "Your email address is changed." Everyone stays signed in; reload `/v1/me` if signed in.
4. `400 INVALID_TOKEN`: used or expired (24 hours). They can start again from their settings.
5. `409 CONFLICT`: another account took that address meanwhile.

## `/undo-email-change`

For someone who didn't change their email themselves, so treat it as a security page.

1. Explain: "Your email address was changed. Undo it to put back this address and sign out every device."
2. The button sends `POST /v1/me/change-email/undo` with `{ "token" }`.
3. `204`: "Your old address is back, and every device is signed out. Whoever changed it may know your password: set a new one now." Link to `/forgot-password`, and clear any signed-in state.
4. `400 INVALID_TOKEN`: used or expired (7 days). Ask them to contact support.
5. `409 CONFLICT`: another account has the old address now. Ask them to contact support.

## `/invitation`

The one page that calls the API on load, because reading changes nothing.

1. On load, `GET /v1/invitations/{token}` (public). It returns `account` (`name`, `kind`, `logoUrl`), `invitedBy.name`, `role`, `email` (who it's for) and `expiresAt`.
2. Show it: "{invitedBy.name} invited you to join {account.name} as a lead hiring manager."
3. What comes next depends on who's looking:
   - **Not signed in:** "Sign in" and "Create an account", with the invited email filled in. Bring them back to this page afterwards (keep the token, such as in a `returnTo` parameter). Someone new signs up, then signs in, then accepts. Accepting confirms their address, so they don't need to open the confirmation email first.
   - **Signed in with the invited address:** "Accept" and "Decline".
   - **Signed in with another address:** "This invitation is for {email}. Sign out, then sign in with that address."
4. "Accept" sends `POST /v1/invitations/{token}/accept`. `200` returns the hiring account with their new role: switch to it in hiring mode.
5. "Decline" sends `POST /v1/invitations/{token}/decline`: `204`.

Errors, on load or on answering:

| Answer | Show |
| --- | --- |
| `404` | "This invitation doesn't exist any more." (The account was closed, or whoever sent it left.) |
| `410 GONE` | The `message`, which says whether it was accepted, declined, cancelled or has expired. "Ask whoever invited you for a new one." |
| `403 FORBIDDEN` | The `message`: it's for another address, or staff can't join. |
| `409 CONFLICT` | "You're already a member." Link to the account. |

## `/accounts/{accountId}/team`

A page of the signed-in app (sign in first, then return here). For owners and admins it shows the members, pending invitations and join requests. See [06-hiring-accounts-and-teams.md](06-hiring-accounts-and-teams.md).

## If a path changes

The emails are in the backend's `src/emails/`. A page here can't move without changing the email that links to it, in the same change.
