# Authentication and account settings

## How sign-in works

| | Access token | Refresh token |
| --- | --- | --- |
| What | A signed token (JWT) | A random token, in the `refresh_token` cookie |
| Lives | 15 minutes (`expiresIn: 900`) | 30 days, renewed at each refresh |
| Kept | In memory only: a variable, never `localStorage` | By the browser; page scripts can't read it |
| Sent | `Authorization: Bearer <token>` on every signed-in request | Automatically, only to `POST /v1/auth/refresh` |

Each sign-in is a **session**, one per device. `POST /v1/auth/refresh` swaps the cookie for a new access token and a new cookie. **Each refresh token works once:** if an old one comes back, someone has a copy, so the API ends every session of that user. Two refreshes with the same token within 10 seconds (such as two tabs at once) both succeed, but don't rely on it: refresh one at a time (below).

Keeping the access token in memory means it's gone on reload. That's expected: on start, the app asks for a new one with the cookie.

## The API wrapper

One function for every call: it adds the token and the cookie, turns errors into exceptions, and refreshes the token once when it expires. Adapt it to your framework.

```ts
const API = import.meta.env.VITE_API_URL; // such as http://localhost:8080

let accessToken: string | null = null;
let refreshing: Promise<boolean> | null = null;

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details: { field: string | null; message: string }[] = [],
    public requestId?: string,
    public retryAfterSeconds?: number,
  ) {
    super(message);
  }
}

export function setAccessToken(token: string | null) {
  accessToken = token;
}

/** Gets a new access token with the cookie. One at a time, across every tab of this browser. */
export function refreshAccessToken(): Promise<boolean> {
  refreshing ??= navigator.locks
    .request("ai-recruiter-refresh", async () => {
      const res = await fetch(`${API}/v1/auth/refresh`, { method: "POST", credentials: "include" });
      accessToken = res.ok ? (await res.json()).accessToken : null;
      return res.ok;
    })
    .finally(() => (refreshing = null));
  return refreshing;
}

export async function api<T = unknown>(path: string, init: RequestInit = {}, retried = false): Promise<T> {
  const headers = new Headers(init.headers);
  if (accessToken) headers.set("Authorization", `Bearer ${accessToken}`);
  if (typeof init.body === "string") headers.set("Content-Type", "application/json");
  const res = await fetch(`${API}${path}`, { ...init, headers, credentials: "include" });
  if (res.status === 204) return undefined as T;
  const body = await res.json().catch(() => null);
  if (res.ok) return body as T;

  const error = body?.error ?? {};
  // An expired access token: refresh once and try again. (Not for wrong passwords, which are also 401.)
  if (res.status === 401 && error.code === "UNAUTHENTICATED" && accessToken && !retried) {
    if (await refreshAccessToken()) return api<T>(path, init, true);
    onSignedOut();
  }
  if (error.code === "ACCOUNT_DISABLED") onSignedOut("Your account is suspended. Contact support.");
  throw new ApiError(
    res.status,
    error.code ?? "INTERNAL_ERROR",
    error.message ?? "Something went wrong. Please try again.",
    error.details,
    error.requestId ?? res.headers.get("X-Request-Id") ?? undefined,
    Number(res.headers.get("Retry-After")) || undefined,
  );
}

export const json = (body: unknown) => JSON.stringify(body);
// Usage: await api("/v1/me", { method: "PATCH", body: json({ name: "Ada Obi" }) });

function onSignedOut(reason?: string) {
  accessToken = null;
  // Clear the signed-in state and show the sign-in page, with the reason if there is one.
}
```

Notes on it:

- `navigator.locks` (the Web Locks API) makes tabs take turns refreshing, so two tabs never send the same refresh token far apart. All current browsers have it.
- To keep tabs in step on sign-out, post a message on a `BroadcastChannel` when signing out, and have other tabs clear their state. (They'd find out anyway: their next request fails and refreshing fails.)
- To avoid a failed request every 15 minutes, refresh a minute before `expiresIn` runs out. Not required: the retry above covers it.

## Starting the app

```ts
async function start() {
  if (await refreshAccessToken()) {
    const me = await api<Me>("/v1/me"); // signed in: show the app
  } else {
    // not signed in: show public pages
  }
}
```

Show a short loading state while this runs, rather than a flash of the sign-in page.

## Signing up

`POST /v1/auth/sign-up` with `name`, `email`, `password` and, in production, `captchaToken` ([02-setup-and-connecting.md](02-setup-and-connecting.md#the-captcha)).

- **Password rules:** 10 to 128 characters; not one that appeared in a known data breach; not containing the part of the email before the `@`. Say the length rule on the form; the API reports the others on the `password` field.
- The answer is always `202` with a message, **whether or not the email already had an account**: the existing owner is emailed instead. Show "Check your email to confirm your address" either way.
- Sign-up doesn't sign in. Go on to sign in (with the password just typed, or by sending them to the sign-in page).

## Confirming the email address

The email links to `/verify-email?token=...` ([05-email-link-pages.md](05-email-link-pages.md)).

- People can sign in and look around before confirming. `user.emailVerified` says whether they have.
- While it's `false`, show a banner: "Confirm your email address. [Send the link again]". The button calls `POST /v1/auth/verify-email/resend` (signed in; once a minute). `409 EMAIL_ALREADY_VERIFIED` means it's done: reload `/v1/me`.
- Some actions need a confirmed address and answer `403` without one: inviting people and asking to join a company today; posting jobs and applying later. The message says so.

## Signing in

`POST /v1/auth/sign-in` with `email` and `password`.

| Answer | Meaning | Next |
| --- | --- | --- |
| `200` | Signed in: `{ accessToken, tokenType, expiresIn, user }` | Keep the token, show the app |
| `202` | Right password, but two-step verification is on: `{ challengeToken, expiresAt }` | Show the code page |
| `401 INVALID_CREDENTIALS` | Wrong email or password (the same answer for an unknown email) | "Wrong email or password" |
| `403 ACCOUNT_DISABLED` | Suspended or banned | Explain; don't sign in |
| `429 RATE_LIMITED` | Too many failed tries | Show the wait, and the "Forgot password?" link |

**Wrong passwords slow sign-in down.** After 5 failures for one email, each try waits longer (1, 2, 4… seconds); after 10, signing in is paused for 15 minutes and the owner is emailed. `Retry-After` gives the seconds. Resetting the password ends the pause, so point to "Forgot password?".

**A browser the account hasn't used before** emails the owner about the new sign-in. Nothing to do in the frontend.

### The two-step code page

After a `202`, ask for the 6-digit code from the authenticator app, with a "Use a recovery code instead" option. Send `POST /v1/auth/sign-in/two-step` with the `challengeToken` and either `code` or `recoveryCode`.

- `200` signs in, as above.
- `400` with `details` on `code` or `recoveryCode`: wrong, or expired. Let them try again (5 tries per challenge).
- `401`: the challenge is used, expired (after 5 minutes) or out of tries. Go back to the password step.
- Using a recovery code emails the owner, saying how many are left.

Keep the `challengeToken` in page state only.

## Forgot password, and resetting it

1. `POST /v1/auth/forgot-password` with `email` and `captchaToken`. Always `202`: show "If that address has an account, we've emailed a link".
2. The email links to `/reset-password?token=...`, which asks for the new password and sends `POST /v1/auth/reset-password` with `token` and `password`.
3. `204`: every device is signed out. Send them to sign in.
4. `INVALID_TOKEN`: the link is used or expired (it lasts an hour). Offer to send a new one. A password that breaks a rule is a `VALIDATION_FAILED` on `password`, and the link still works.

## Signing out

- `POST /v1/auth/sign-out` ends this device's session and removes the cookie. Then clear the token and signed-in state.
- `POST /v1/auth/sign-out-everywhere` ends every session, this one too ("Sign out of all devices").

## Account settings

All need a signed-in user. Fields and errors are in the [API reference](api-reference.md#me).

### Profile

`GET /v1/me`, `PATCH /v1/me` with `name` and/or `phone`. Phones must be in international format: `+` and 8 to 15 digits, such as `+2348012345678`. Let people type `0801 234 5678` and convert it (`0` to `+234`, spaces removed) before sending. `phone: null` removes the number.

### Email address

1. `POST /v1/me/change-email` with `newEmail` and `password`. Always `202`: "We've sent a link to the new address". The address doesn't change yet.
2. The link opens `/confirm-email-change?token=...`, which changes it.
3. The old address gets a notice with an undo link (`/undo-email-change?token=...`), working for 7 days. Undoing puts the old address back and signs out every device: they should then reset the password.

### Password

`POST /v1/me/change-password` with `currentPassword` and `newPassword`. The same rules as sign-up, and it must differ from the current one. This device stays signed in; all others are signed out, and the owner is emailed.

### Signed-in devices

`GET /v1/me/sessions` lists them (paged): `device` (such as "Chrome on Windows"), `ipAddress`, `signedInAt`, `lastActiveAt`, and `current` for this one. `DELETE /v1/me/sessions/{sessionId}` signs one out; for this device, use sign-out instead, which also removes the cookie.

### Two-step verification

| Step | Call | Notes |
| --- | --- | --- |
| See the status | `GET /v1/me/two-step` | `enabled`, `enabledAt`, `recoveryCodesLeft` |
| Start | `POST /v1/me/two-step/setup` | Returns `secret` and `otpauthUrl`. Draw `otpauthUrl` as a QR code (any QR library); show `secret` for typing in by hand |
| Turn on | `POST /v1/me/two-step/enable` with `password` and `code` | Returns 10 `recoveryCodes`, **shown once**: offer copy and download, and ask them to keep them safe |
| New recovery codes | `POST /v1/me/two-step/recovery-codes` with `code` | Replaces the old ones; suggest it when `recoveryCodesLeft` is low |
| Turn off | `POST /v1/me/two-step/disable` with `password` and `code` or `recoveryCode` | Staff can't turn it off |

Starting setup again replaces the secret, so the QR code from an earlier attempt stops working.

### Notification settings

`GET` and `PATCH /v1/me/notification-settings`: on/off switches under `email` (`applicationUpdates`, `newApplicants`, `interviewReminders`, `productNews`). Send only the ones that changed. Security emails (new sign-ins, password and email changes, lockouts) always go and aren't a setting.

## Suspended and banned accounts

Any request can answer `403 ACCOUNT_DISABLED`. Sign out and explain that the account is suspended, with a way to contact support.

## Staff

- `user.kind` is `"staff"`. Staff use the admin console, not the main app: send them there after sign-in.
- Staff must turn on two-step verification. Until then, staff tools answer `403 TWO_STEP_REQUIRED`: take them to the two-step setup. After that, every staff sign-in needs a code.
- Staff sessions end 12 hours after signing in, whatever the refresh token says; then they sign in again.
- `GET /v1/admin/me` gives their role and permissions: show only the tools they may use.
