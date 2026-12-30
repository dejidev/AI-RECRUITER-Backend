# Setup and connecting

## Running the API locally

The backend's [README](../../README.md) has the full setup. In short, with Node 24:

```sh
npm install
cp .env.example .env      # then fill in the database URLs and secrets it asks for
npm run db:deploy         # create the tables
npm run dev               # the API, on http://localhost:8080
npm run dev:worker        # the background worker, in a second terminal: it sends emails
```

The settings that matter to the frontend, all in the backend's `.env`:

| Setting | Local value | Why it matters |
| --- | --- | --- |
| `CORS_ORIGINS` | `http://localhost:5173` | Origins allowed to call the API from a browser, comma-separated. Vite's dev server uses 5173; add yours if it differs. |
| `FRONTEND_URL` | `http://localhost:5173` | Where links in emails point, such as `<FRONTEND_URL>/verify-email?token=...`. |
| `EMAIL_DRIVER` | `log` | Emails aren't sent: the worker writes each one, link included, to its log. Open the link from there. |
| `CAPTCHA_DRIVER` | `off` | Sign-up and forgot-password don't check the CAPTCHA, so `captchaToken` can be left out. |
| `STORAGE_DRIVER` | `memory` | Uploaded files (logos) live in memory and vanish on restart. |
| `RATE_LIMIT` | `on` | Set `off` to stop limits getting in the way while testing; keep them on to test `429` handling. |

Emails need the worker. Without `npm run dev:worker`, they're queued but never written or sent.

## Addresses

| What | Where |
| --- | --- |
| The API | `http://localhost:8080/v1/...` |
| Health check | `GET http://localhost:8080/health` (outside `/v1`) |
| Interactive API docs | `http://localhost:8080/v1/docs/` |
| The OpenAPI document | `http://localhost:8080/v1/openapi.json` |

Keep the API's base URL in one setting (such as `VITE_API_URL`), so production can point elsewhere.

## A typed client from the OpenAPI document

The API describes itself in OpenAPI 3.1, generated from the same schemas that check requests, so generated types match what the API accepts and returns. One way, in the frontend's repository:

```sh
npm install --save-dev openapi-typescript
npx openapi-typescript http://localhost:8080/v1/openapi.json -o src/api/schema.d.ts
```

Then use the types with a small fetch wrapper, or with a client built on them such as `openapi-fetch`. Regenerate whenever the API changes; a script in `package.json` makes it one command.

Whatever the client, every request must:

- send `credentials: "include"`, so the browser stores and sends the refresh token cookie;
- send `Authorization: Bearer <access token>` once signed in;
- send JSON with `Content-Type: application/json` (uploads use `multipart/form-data` instead).

[04-authentication.md](04-authentication.md) shows a wrapper that does all three and refreshes the token when it expires.

## Cookies, CORS and domains

Sign-in sets two cookies, both `HttpOnly` (page scripts can't read them), `Secure` and `SameSite=Strict`:

| Cookie | Path | Lasts | Purpose |
| --- | --- | --- | --- |
| `refresh_token` | `/v1/auth/refresh` | 30 days, renewed at each refresh | Swapped for a new access token |
| `device_id` | `/v1/auth/sign-in` | A year | Recognises the browser, so a sign-in from a new one emails the owner |

The frontend never reads or sets these; it only has to send requests with `credentials: "include"`. What it does need to get right:

- **The frontend and the API must be on the same site in production**: the same registrable domain, such as `app.example.ng` and `api.example.ng`. `SameSite=Strict` cookies aren't sent between different sites, so a frontend on `something.vercel.app` calling an API on `something.onrender.com` would never stay signed in. Give both a custom domain under one name.
- **Locally**, `localhost:5173` and `localhost:8080` count as the same site (ports don't matter), so it works as it is.
- **`Secure` cookies over plain `http://localhost`** work in Chrome, Edge and Firefox, which treat localhost as secure. Safari may refuse them; use another browser for local work, or serve both over HTTPS.
- **CORS:** the API answers only the origins in `CORS_ORIGINS`, with credentials allowed. Page scripts can read two response headers besides the usual ones: `X-Request-Id` and `Retry-After`.

## The CAPTCHA

Forms anyone can submit without signing in (sign-up and forgot-password) need a CAPTCHA in production: [Cloudflare Turnstile](https://developers.cloudflare.com/turnstile/).

1. Create a Turnstile widget in Cloudflare for the frontend's domain. It gives a **site key** (public, goes in the frontend) and a **secret key** (goes in the backend's `TURNSTILE_SECRET_KEY`).
2. Render the widget on the form, and send its token as `captchaToken` in the body.
3. A token works once, within 5 minutes. If the API answers `CAPTCHA_FAILED`, reset the widget so the person gets a new token, and let them submit again.
4. `503 SERVICE_UNAVAILABLE` means Cloudflare couldn't be reached: ask them to try again in a minute.

Locally, with `CAPTCHA_DRIVER=off`, the widget can be left out, or use Cloudflare's test site keys.

## Staff accounts for testing

Nobody can sign up as staff. To try the admin endpoints locally, create a super admin with `npm run staff:super-admin -- <email> "<name>"` in the backend, sign in as them, and turn on two-step verification: staff tools answer `403 TWO_STEP_REQUIRED` until it's on.
