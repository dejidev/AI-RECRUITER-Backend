import assert from "node:assert/strict";
import { after, test } from "node:test";
import { db } from "../src/lib/db.js";
import { codeAt, stepAt } from "../src/lib/totp.js";
import { STAFF_SESSION_HOURS } from "../src/services/auth.service.js";
import { call, refreshCookie, startApi, TEST_PASSWORD, testEmails } from "./api.js";
import { deleteTestRoles, fromBase32, staffUser, turnOnTwoStep } from "./staff.js";

// Signing in as staff: two-step verification is required, and sessions last 12 hours.

const api = startApi();
const emails = testEmails("staff-sign-in");

after(async () => {
  await api.close();
  await db.user.deleteMany({ where: { email: { in: emails.all } } });
  await deleteTestRoles();
  await db.$disconnect();
});

const signIn = (email: string) => call(api.base, "/v1/auth/sign-in", { body: { email, password: TEST_PASSWORD } });
const adminMe = (accessToken: string) => call(api.base, "/v1/admin/me", { token: accessToken });
const refresh = (refreshToken: string) => call(api.base, "/v1/auth/refresh", { method: "POST", refreshToken });
const HOUR_MS = 3_600_000;
const hoursLeft = (end: Date) => (end.getTime() - Date.now()) / HOUR_MS;

test("staff without two-step sign in with the password, only to turn it on", async () => {
  const staff = await staffUser(api.base, emails, { permissions: ["users.read"], twoStep: false });
  const res = await signIn(staff.email);
  assert.equal(res.status, 200);
  assert.equal(res.body.user.kind, "staff");
  const token: string = res.body.accessToken;
  const closed = await adminMe(token);
  assert.equal(closed.status, 403);
  assert.equal(closed.body.error.code, "TWO_STEP_REQUIRED");
  assert.equal((await call(api.base, "/v1/me/two-step", { token })).status, 200, "their own settings still open");

  await turnOnTwoStep(api.base, token);
  assert.equal((await adminMe(token)).status, 200);
});

test("with two-step on, every staff sign-in needs a code", async () => {
  const staff = await staffUser(api.base, emails, { superAdmin: true });
  const res = await signIn(staff.email);
  assert.equal(res.status, 202, "a challenge, not tokens");
  assert.equal(refreshCookie(res), null);

  // Turning two-step on used this 30 seconds' code; the next one is accepted early.
  const code = codeAt(fromBase32(staff.secret ?? ""), stepAt(new Date()) + 1);
  const done = await call(api.base, "/v1/auth/sign-in/two-step", { body: { challengeToken: res.body.challengeToken, code } });
  assert.equal(done.status, 200);
  assert.equal((await adminMe(done.body.accessToken)).status, 200);
});

test("staff sessions end 12 hours after signing in, however often they refresh", async () => {
  const staff = await staffUser(api.base, emails, { permissions: [], twoStep: false });
  const res = await signIn(staff.email);
  const cookie = refreshCookie(res);
  assert.ok(cookie);
  const [sessionId = ""] = cookie.value.split(".");
  const session = await db.session.findUniqueOrThrow({ where: { id: sessionId } });
  assert.ok(Math.abs(hoursLeft(session.expiresAt) - STAFF_SESSION_HOURS) < 0.05, "ends 12 hours from now");
  assert.ok(Math.abs(Number(cookie.attrs.get("max-age")) - STAFF_SESSION_HOURS * 3600) < 60, "the cookie ends with it");

  // As if signed in an hour ago: a refresh now leaves the end where it was.
  const end = new Date(Date.now() + (STAFF_SESSION_HOURS - 1) * HOUR_MS);
  await db.session.update({ where: { id: sessionId }, data: { expiresAt: end, refreshedAt: new Date(Date.now() - HOUR_MS) } });
  const refreshed = await refresh(cookie.value);
  assert.equal(refreshed.status, 200);
  const after = await db.session.findUniqueOrThrow({ where: { id: sessionId } });
  assert.equal(after.generation, 1, "the refresh happened");
  assert.equal(after.expiresAt.getTime(), end.getTime(), "but didn't move the end");
  const newCookie = refreshCookie(refreshed);
  assert.ok(newCookie);
  assert.ok(Math.abs(Number(newCookie.attrs.get("max-age")) - (STAFF_SESSION_HOURS - 1) * 3600) < 60);

  await db.session.update({ where: { id: sessionId }, data: { expiresAt: new Date(Date.now() - 1000) } });
  assert.equal((await refresh(newCookie.value)).status, 401, "over once the 12 hours are up");
});
