import assert from "node:assert/strict";
import { after, test } from "node:test";
import { db } from "../src/lib/db.js";
import { errorBody } from "../src/schemas/common.schema.js";
import { call, signIn, signedInUser, startApi, TEST_PASSWORD, testEmails } from "./api.js";

// Changing the password while signed in.

const api = startApi();
const emails = testEmails("change-password");

after(async () => {
  await api.close();
  await db.user.deleteMany({ where: { email: { in: emails.all } } });
  await db.$disconnect();
});

const NEW_PASSWORD = "a brand new password";
const change = (accessToken: string | undefined, body: object) =>
  call(api.base, "/v1/me/change-password", { body, token: accessToken });
const signInWith = (email: string, password: string) =>
  call(api.base, "/v1/auth/sign-in", { body: { email, password } });
const refresh = (refreshToken: string) => call(api.base, "/v1/auth/refresh", { method: "POST", refreshToken });

test("a wrong current password is a 400 on that field, not a 401, and changes nothing", async () => {
  const me = await signedInUser(api.base, emails);

  const res = await change(me.accessToken, { currentPassword: "not my password", newPassword: NEW_PASSWORD });
  assert.equal(res.status, 400);
  assert.ok(errorBody.safeParse(res.body).success, "matches the API docs");
  assert.equal(res.body.error.code, "VALIDATION_FAILED");
  assert.deepEqual(res.body.error.details, [{ field: "currentPassword", message: "is wrong" }]);

  assert.equal((await signInWith(me.email, TEST_PASSWORD)).status, 200, "the password is unchanged");
  assert.equal((await call(api.base, "/v1/me", { token: me.accessToken })).status, 200, "still signed in");
});

test("the new password must differ from the current one and follow the sign-up rules", async () => {
  const me = await signedInUser(api.base, emails);
  const name = me.email.split("@")[0] ?? "";

  for (const [newPassword, message] of [
    [TEST_PASSWORD, /different from your current password/],
    [`${name} is me`, /email address/],
    ["short", /at least 10 characters/],
  ] as const) {
    const res = await change(me.accessToken, { currentPassword: TEST_PASSWORD, newPassword });
    assert.equal(res.status, 400);
    assert.equal(res.body.error.details[0].field, "newPassword");
    assert.match(res.body.error.details[0].message, message);
  }
});

test("changing the password keeps this device signed in, signs out the others and queues the confirmation", async () => {
  const me = await signedInUser(api.base, emails);
  const other = await signIn(api.base, me.email);

  const res = await change(me.accessToken, { currentPassword: TEST_PASSWORD, newPassword: NEW_PASSWORD });
  assert.equal(res.status, 204);

  assert.equal((await call(api.base, "/v1/me", { token: me.accessToken })).status, 200, "this device stays signed in");
  assert.equal((await refresh(me.refreshToken)).status, 200);
  assert.equal((await call(api.base, "/v1/me", { token: other.accessToken })).status, 401, "the other device is signed out");
  assert.equal((await refresh(other.refreshToken)).status, 401);

  assert.equal((await signInWith(me.email, TEST_PASSWORD)).status, 401, "the old password no longer works");
  assert.equal((await signInWith(me.email, NEW_PASSWORD)).status, 200);

  const jobs = await db.$queryRaw<{ name: string; data: unknown }[]>`
    SELECT name, data FROM pgboss.job WHERE name = 'email.password-changed' AND data->>'userId' = ${me.userId}`;
  assert.deepEqual(jobs, [{ name: "email.password-changed", data: { userId: me.userId, how: "change" } }]);
});

test("changing the password needs a signed-in user", async () => {
  const res = await change(undefined, { currentPassword: TEST_PASSWORD, newPassword: NEW_PASSWORD });
  assert.equal(res.status, 401);
  assert.equal(res.body.error.code, "UNAUTHENTICATED");
});
