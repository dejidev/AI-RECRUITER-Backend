# API conventions

Rules that hold for every endpoint. The [API reference](api-reference.md) gives each endpoint's details.

## Requests

- **Paths:** everything is under `/v1`. Path ids go in the path (`/v1/accounts/{accountId}/members`), filters and paging in the query string.
- **Bodies are JSON**, at most 200 KB, with `Content-Type: application/json`. Uploads are the exception (below).
- **Signed-in requests** send `Authorization: Bearer <access token>`. Public ones work without it.
- **Unknown fields are refused** (`VALIDATION_FAILED`), so a typo in a field name fails loudly instead of being ignored.
- **Text is trimmed.** Leading and trailing spaces are removed, and email addresses are lowercased, before anything is checked or saved.

### Changing things with `PATCH`

| You send | Result |
| --- | --- |
| A field left out | Unchanged |
| A value | Changed |
| `null` | Cleared (only for optional fields) |
| `""` for optional text | Cleared, the same as `null` |

So a form can send only what changed. Sending a whole form works too.

## Responses

| Status | Meaning |
| --- | --- |
| `200` | Done; the body has the result |
| `201` | Created; the body is the new thing |
| `202` | Accepted: something happens next, usually an email. The body is `{ "message": "..." }`, which is fine to show |
| `204` | Done, and there's no body |
| `302` | A redirect (only logo images) |

Fields that can be empty are present with the value `null`, never left out. Every response has an `X-Request-Id` header.

## Ids

Ids are UUIDv7s, such as `0193f8c4-7a1e-7c3b-9d2e-4f5a6b7c8d9e`. They sort by creation time, are safe in URLs, and are all an API path needs. Anything else where an id should be gets `400 VALIDATION_FAILED`, so a mistyped URL can show "not found" without calling the API.

A member's `id` is their **membership** id (used in member paths); `userId` is the person's account. Don't mix them up.

## Dates and times

- The API sends times as ISO 8601 strings in UTC, such as `2026-12-29T14:30:00.000Z`, and expects the same.
- Show them in West Africa Time (`Africa/Lagos`, UTC+1) unless the person chose another time zone: `new Intl.DateTimeFormat("en-NG", { timeZone: "Africa/Lagos", dateStyle: "medium", timeStyle: "short" })`.
- Emails write times in West Africa Time, so the app should match.

## Errors

Every error has the same shape:

```json
{
  "error": {
    "code": "VALIDATION_FAILED",
    "message": "email: must be a valid email address",
    "details": [{ "field": "email", "message": "must be a valid email address" }],
    "requestId": "73474318-9b36-46ef-8876-aff44b369886"
  }
}
```

- **`code`** is stable: branch on it in code. The full list is below.
- **`message`** is plain English written for people. It's fine to show as it is, and often says what to do ("Confirm your email address before inviting people").
- **`details`** appears only on `VALIDATION_FAILED`: one item per problem. `field` is the path to the field, such as `email`, `leadId` or `stages.2.name` (the third stage's name), and `null` for a problem with the whole request.
- **`requestId`** matches the `X-Request-Id` header. Show it on unexpected errors ("Something went wrong. Reference: 7347…") so a bug report can be traced.

### Showing errors on forms

1. For `VALIDATION_FAILED`, put each `details[].message` under the field named by `details[].field`, prefixed with the field's label ("Email must be a valid email address"). A detail whose field isn't on the form, or is `null`, goes at the top of the form.
2. For any other code, show `message` at the top of the form or in a toast.
3. Keep what the person typed: never clear the form on an error.

Check what's easy to check before sending (required fields, lengths, email format, matching passwords), but let the API have the last word: some rules, such as "this password appeared in a data breach", only the API can check.

### Error codes

| Code | Status | What happened | What the frontend should do |
| --- | --- | --- | --- |
| `VALIDATION_FAILED` | 400 | A field is missing, malformed or breaks a rule | Show `details` on the form |
| `INVALID_JSON` | 400 | The body isn't valid JSON | A frontend bug: log it |
| `BAD_REQUEST` | 400 | Something else about the request is wrong | Show `message` |
| `INVALID_TOKEN` | 400 | An emailed link is unknown, used or expired | Say so, and offer to send a new link |
| `CAPTCHA_FAILED` | 400 | The CAPTCHA token is missing, used or expired | Reset the widget and let them retry |
| `UNAUTHENTICATED` | 401 | No access token, or it expired, or its session ended | Refresh the token and retry once; if refreshing fails, show the sign-in page |
| `INVALID_CREDENTIALS` | 401 | Wrong email or password | "Wrong email or password" |
| `ACCOUNT_DISABLED` | 403 | The person's account is suspended or banned | Sign out and explain |
| `FORBIDDEN` | 403 | Signed in, but not allowed (often their role) | Show `message`, which says who may |
| `TWO_STEP_REQUIRED` | 403 | A staff member hasn't turned on two-step verification | Send them to set it up |
| `EMAIL_ALREADY_VERIFIED` | 409 | Asked to confirm an address that's confirmed | Refresh `/v1/me` and hide the prompt |
| `NOT_FOUND` | 404 | No such thing, or the caller may not know it exists | A "not found" page or message |
| `CONFLICT` | 409 | The request clashes with the current state (a duplicate name, already a member, already answered) | Show `message`; refresh the data if it may be stale |
| `JOB_INCOMPLETE` | 409 | A job lacks something publishing needs: when publishing or resuming it, or editing one that isn't a draft | Show `details` on the job form, as for `VALIDATION_FAILED` ([09-jobs.md](09-jobs.md#publishing)) |
| `GONE` | 410 | An invitation link that was used, cancelled or expired | Show `message`, which says which |
| `PAYLOAD_TOO_LARGE` | 413 | The JSON body is over 200 KB | A frontend bug, or text pasted in that's far too long |
| `FILE_TOO_LARGE` | 413 | An uploaded file is over the limit | Say what the limit is |
| `INVALID_UPLOAD` | 400 | The file is missing or empty | Ask for the file again |
| `UNSUPPORTED_MEDIA_TYPE` | 415 | The file isn't a type that's accepted | Say which types are |
| `RATE_LIMITED` | 429 | Too many requests, or too many tries | Wait (below) |
| `INTERNAL_ERROR` | 500 | A bug or an outage on the server | "Something went wrong", with the `requestId` |
| `SERVICE_UNAVAILABLE` | 503 | A service the API needs is down (such as the CAPTCHA) | "Try again in a minute" |

### 404 or 403?

For a hiring account the caller isn't in, the API answers `404`, exactly as if it didn't exist, so ids can't be used to find out which accounts exist. A `403` means the account exists, the caller is in it, and their role can't do this.

Some public endpoints give the **same answer whether or not an email has an account** (sign-up, forgot password, changing email). This is deliberate: show the same "check your email" message either way, and don't try to tell the cases apart.

## Lists and paging

Most lists come a page at a time, newest first:

```json
{ "data": [ ... ], "nextCursor": "0193f8c4-7a1e-7c3b-9d2e-4f5a6b7c8d9e" }
```

- `?limit=` sets the page size: default 20, at most 100.
- For the next page, send `?cursor=<nextCursor>` with the same filters. `nextCursor` is `null` on the last page.
- A cursor still works if items are added or deleted meanwhile, so "Load more" and infinite scroll are both safe. There are no page numbers or totals.

A few short lists come whole, as `{ "data": [ ... ] }` without `nextCursor`: your hiring accounts (at most a handful), an agency's clients (at most 500), and lookup results (at most 10).

## Rate limits

Every endpoint that does real work has a limit per IP address, and some have their own per account (verification emails: one a minute; domain codes: one a minute, 5 a day). Going over answers `429 RATE_LIMITED`.

- The `Retry-After` header, when present, is the number of seconds to wait. Show a countdown and re-enable the button when it ends.
- Without it, ask them to wait a little and try again.
- Disable submit buttons while a request is in flight, so double clicks don't use up the limit.

Sign-in has its own stricter rules for wrong passwords: see [04-authentication.md](04-authentication.md#signing-in).

## Uploads

Files go as `multipart/form-data`, with the file in the field the endpoint names. Don't set `Content-Type` yourself: the browser adds it with the boundary.

```ts
const form = new FormData();
form.append("logo", file);
await api(`/v1/accounts/${accountId}/logo`, { method: "PUT", body: form });
```

Each upload endpoint says its types and size: a logo is a PNG, JPEG or WebP image of up to 2 MB. The API checks the file's contents, not its name. Check the size and type before uploading anyway, and resize large images in the browser, to save the person's data.

## Images

A logo's `logoUrl` is a path on the API, such as `/v1/accounts/{id}/logo?v=...`. Put the API's base URL in front of it and use it directly in `<img src>`: it's public and redirects to the image. It changes when the logo changes, so browsers can cache it safely.
