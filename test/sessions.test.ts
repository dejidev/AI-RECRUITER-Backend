import assert from "node:assert/strict";
import { after, test } from "node:test";
import { env } from "../src/env.js";
import { db } from "../src/lib/db.js";
import { makeRefreshToken, newTokenSecret, verifyAccessToken } from "../src/lib/tokens.js";
import { accessTokenBody } from "../src/schemas/auth.schema.js";
import { errorBody } from "../src/schemas/common.schema.js";
import { call, refreshCookie, type Reply, signedInUser, signIn, startApi, testEmails } from "./api.js";

// Refreshing, reuse detection and signing out: milestone 8's "done when" test. Through
// the real app and the test database; every user here is deleted after.

const api = startApi();
const emails = testEmails("sessions");

after(async () => {
  await api.close();
  await db.user.deleteMany({ where: { email: { in: emails.all } } });
  await db.$disconnect();
});

const refresh = (refreshToken?: string) => call(api.base, "/v1/auth/refresh", { method: "POST", refreshToken });
const getMe = (token: string) => call(api.base, "/v1/me", { token });
const signOut = (token?: string) => call(api.base, "/v1/auth/sign-out", { method: "POST", token });

/** Makes the session's last refresh look older than the 10-second grace period. */
const pastGrace = (sessionId: string) =>
  db.session.update({ where: { id: sessionId }, data: { refreshedAt: new Date(Date.now() - 60_000) } });

const newToken = (res: Reply) => {
  const cookie = refreshCookie(res);
  assert.ok(cookie?.value, "sets a new refresh cookie");
  return cookie.value;
};

function assertRefused(res: Reply, status = 401, code = "UNAUTHENTICATED") {
  assert.equal(res.status, status);
  assert.equal(res.body.error.code, code);
  assert.ok(errorBody.safeParse(res.body).success);
  const cookie = refreshCookie(res);
  assert.ok(cookie, "clears the refresh cookie");
  assert.equal(cookie.value, "");
  assert.match(cookie.attrs.get("expires") ?? "", /1970/);
  assert.equal(cookie.attrs.get("path"), "/v1/auth/refresh");
}

test("refresh swaps the refresh token for a new one and gives a new access token", async () => {
  const me = await signedInUser(api.base, emails);
  const before = await db.session.findUniqueOrThrow({ where: { id: me.sessionId } });

  const res = await refresh(me.refreshToken);
  assert.equal(res.status, 200);
  assert.ok(accessTokenBody.safeParse(res.body).success, "matches the API docs");
  assert.deepEqual(verifyAccessToken(res.body.accessToken), { userId: me.userId, sessionId: me.sessionId, staff: false });
  assert.equal((await getMe(res.body.accessToken)).status, 200);

  const token = newToken(res);
  assert.notEqual(token, me.refreshToken);
  assert.ok(token.startsWith(`${me.sessionId}.1.`), "the next generation of the same session");
  const cookie = refreshCookie(res);
  assert.ok(cookie?.attrs.has("httponly"));
  assert.equal(cookie?.attrs.get("samesite"), "Strict");

  const after = await db.session.findUniqueOrThrow({ where: { id: me.sessionId } });
  assert.equal(after.generation, 1);
  assert.ok(after.expiresAt > before.expiresAt, "the session runs 30 days from now");

  // And again from the new token.
  const second = await refresh(token);
  assert.equal(second.status, 200);
  assert.ok(newToken(second).startsWith(`${me.sessionId}.2.`));
});

test("using an old refresh token again ends every session of that user, and only that user", async () => {
  const me = await signedInUser(api.base, emails);
  const otherDevice = await signIn(api.base, me.email);
  const someoneElse = await signedInUser(api.base, emails);

  const first = await refresh(me.refreshToken);
  const current = newToken(first);
  await pastGrace(me.sessionId);

  // The first token again: a copy is in someone else's hands.
  assertRefused(await refresh(me.refreshToken));

  assert.equal(await db.session.count({ where: { userId: me.userId } }), 0, "every session of the user ended");
  assertRefused(await refresh(current), 401);
  assert.equal((await getMe(first.body.accessToken)).status, 401, "access tokens stop at once");
  assert.equal((await getMe(otherDevice.accessToken)).status, 401, "the user's other devices are signed out too");
  assert.equal((await refresh(otherDevice.refreshToken)).status, 401);

  assert.equal((await getMe(someoneElse.accessToken)).status, 200, "other users are untouched");
  assert.equal((await refresh(someoneElse.refreshToken)).status, 200);
});

test("a token two or more refreshes old is caught however soon it comes back", async () => {
  const me = await signedInUser(api.base, emails);
  const gen1 = newToken(await refresh(me.refreshToken));
  newToken(await refresh(gen1));

  // Generation 0, less than a second after generation 2 replaced generation 1.
  assertRefused(await refresh(me.refreshToken));
  assert.equal(await db.session.count({ where: { userId: me.userId } }), 0);
});

test("two refreshes with the same token at the same moment both get the same new token", async () => {
  const me = await signedInUser(api.base, emails);

  const [a, b] = await Promise.all([refresh(me.refreshToken), refresh(me.refreshToken)]);
  assert.equal(a.status, 200);
  assert.equal(b.status, 200);
  assert.equal(newToken(a), newToken(b));

  // Shortly after, one by one (another tab that was a little slower).
  const late = await refresh(me.refreshToken);
  assert.equal(late.status, 200);
  assert.equal(newToken(late), newToken(a));

  const session = await db.session.findUniqueOrThrow({ where: { id: me.sessionId } });
  assert.equal(session.generation, 1, "only one refresh moved the session on");
  assert.equal((await refresh(newToken(a))).status, 200, "and the new token works");
});

test("no token, junk, a forged token or an unknown session are refused without ending anything", async () => {
  const me = await signedInUser(api.base, emails);
  const [sessionId, , signature] = me.refreshToken.split(".");

  assertRefused(await refresh());
  assertRefused(await refresh("junk"));
  // Shaped right, but not signed with this session's secret.
  assertRefused(await refresh(makeRefreshToken(me.sessionId, 0, newTokenSecret())));
  // A generation the session hasn't reached, with a signature copied from another.
  assertRefused(await refresh(`${sessionId}.5.${signature}`));
  // A session that doesn't exist.
  assertRefused(await refresh(makeRefreshToken("01234567-89ab-7def-8123-456789abcdef", 0, newTokenSecret())));

  assert.equal(await db.session.count({ where: { userId: me.userId } }), 1, "the real session is untouched");
  assert.equal((await refresh(me.refreshToken)).status, 200);
});

test("an expired session can't be refreshed, and is deleted", async () => {
  const me = await signedInUser(api.base, emails);
  await db.session.update({ where: { id: me.sessionId }, data: { expiresAt: new Date(Date.now() - 1000) } });
  assertRefused(await refresh(me.refreshToken));
  assert.equal(await db.session.count({ where: { id: me.sessionId } }), 0);
});

test("a suspended account can't refresh", async () => {
  const me = await signedInUser(api.base, emails);
  await db.user.update({ where: { id: me.userId }, data: { status: "suspended" } });
  assertRefused(await refresh(me.refreshToken), 403, "ACCOUNT_DISABLED");
  const session = await db.session.findUniqueOrThrow({ where: { id: me.sessionId } });
  assert.equal(session.generation, 0, "nothing was swapped");
});

test("sign-out ends this session only: its tokens stop at once, other devices carry on", async () => {
  const me = await signedInUser(api.base, emails);
  const otherDevice = await signIn(api.base, me.email);

  const res = await signOut(me.accessToken);
  assert.equal(res.status, 204);
  assert.equal(res.body, null);
  const cookie = refreshCookie(res);
  assert.equal(cookie?.value, "", "clears the refresh cookie");

  assert.equal(await db.session.count({ where: { id: me.sessionId } }), 0);
  assert.equal((await getMe(me.accessToken)).status, 401);
  assert.equal((await refresh(me.refreshToken)).status, 401);
  assert.equal((await signOut(me.accessToken)).status, 401, "signing out twice needs a session");

  assert.equal((await getMe(otherDevice.accessToken)).status, 200);
  assert.equal((await refresh(otherDevice.refreshToken)).status, 200);
});

test("sign-out needs an access token", async () => {
  const res = await signOut();
  assert.equal(res.status, 401);
  assert.equal(res.body.error.code, "UNAUTHENTICATED");
});

test("browsers on the frontend's origin may send the cookie and read X-Request-Id and Retry-After", async () => {
  const origin = env.CORS_ORIGINS[0];
  assert.ok(origin, "CORS_ORIGINS has an origin");
  const preflight = await fetch(`${api.base}/v1/auth/refresh`, {
    method: "OPTIONS",
    headers: { Origin: origin, "Access-Control-Request-Method": "POST" },
  });
  assert.equal(preflight.headers.get("access-control-allow-origin"), origin);
  assert.equal(preflight.headers.get("access-control-allow-credentials"), "true");

  const res = await fetch(`${api.base}/v1/auth/refresh`, { method: "POST", headers: { Origin: "https://elsewhere.example" } });
  assert.equal(res.headers.get("access-control-allow-origin"), null, "other origins get no CORS headers");

  const allowed = await fetch(`${api.base}/v1/auth/refresh`, { method: "POST", headers: { Origin: origin } });
  assert.match(allowed.headers.get("access-control-expose-headers") ?? "", /X-Request-Id/i);
  assert.match(allowed.headers.get("access-control-expose-headers") ?? "", /Retry-After/i);
});
