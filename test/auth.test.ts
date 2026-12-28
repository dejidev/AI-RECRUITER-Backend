import assert from "node:assert/strict";
import { after, test } from "node:test";
import { db } from "../src/lib/db.js";
import { verifyPassword } from "../src/lib/password.js";
import { verifyAccessToken } from "../src/lib/tokens.js";
import { SIGN_UP_MESSAGE, signedInBody, signUpAcceptedBody } from "../src/schemas/auth.schema.js";
import { errorBody } from "../src/schemas/common.schema.js";
import { call, refreshCookie, startApi, testEmails } from "./api.js";

// Sign-up and sign-in, through the real app and the test database. Every user here has
// an address at test.example and is deleted after.

const api = startApi();
const emails = testEmails("auth");

after(async () => {
  await api.close();
  await db.user.deleteMany({ where: { email: { in: emails.all } } });
  await db.$disconnect();
});

const PASSWORD = "correct horse battery";
const signUp = (body: object) => call(api.base, "/v1/auth/sign-up", { body });
const signIn = (body: object, headers?: Record<string, string>) =>
  call(api.base, "/v1/auth/sign-in", { body, headers });

test("sign-up creates the account: email trimmed and lowercased, password hashed", async () => {
  const email = emails.next();
  const res = await signUp({ name: "  Ada Obi ", email: `  ${email.toUpperCase()} `, password: PASSWORD });

  assert.equal(res.status, 202);
  assert.deepEqual(res.body, { message: SIGN_UP_MESSAGE });
  assert.ok(signUpAcceptedBody.safeParse(res.body).success, "matches the API docs");

  const user = await db.user.findUniqueOrThrow({ where: { email } });
  assert.equal(user.name, "Ada Obi");
  assert.notEqual(user.passwordHash, PASSWORD);
  assert.ok(!user.passwordHash.includes(PASSWORD));
  assert.ok(await verifyPassword(PASSWORD, user.passwordHash));
  assert.equal(user.kind, "member");
  assert.equal(user.emailVerifiedAt, null);
});

test("sign-up with an address that has an account gives the same answer and changes nothing", async () => {
  const email = emails.next();
  await signUp({ name: "Ada Obi", email, password: PASSWORD });
  const before = await db.user.findUniqueOrThrow({ where: { email } });

  const again = await signUp({ name: "Someone Else", email: email.toUpperCase(), password: "another long password" });
  assert.equal(again.status, 202);
  assert.deepEqual(again.body, { message: SIGN_UP_MESSAGE });

  const users = await db.user.findMany({ where: { email } });
  assert.equal(users.length, 1);
  assert.deepEqual(users[0], before, "name, password and everything else unchanged");
});

test("sign-up refuses short or long passwords, bad emails, missing names and unknown fields", async () => {
  const fieldsOf = (body: { error: { details?: { field: string | null }[] } }) =>
    body.error.details?.map((d) => d.field);
  const base = { name: "Ada Obi", email: emails.next(), password: PASSWORD };

  for (const [body, field] of [
    [{ ...base, password: "9 chars!!" }, "password"],
    [{ ...base, password: "x".repeat(129) }, "password"],
    [{ ...base, email: "not-an-email" }, "email"],
    [{ ...base, name: "   " }, "name"],
    [{ email: base.email, password: PASSWORD }, "name"],
  ] as const) {
    const res = await signUp(body);
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.equal(res.body.error.code, "VALIDATION_FAILED");
    assert.deepEqual(fieldsOf(res.body), [field]);
    assert.ok(errorBody.safeParse(res.body).success);
  }
  const extra = await signUp({ ...base, kind: "staff" });
  assert.equal(extra.status, 400, "unknown fields such as kind are refused");

  assert.equal(await db.user.count({ where: { email: base.email } }), 0);
});

test("sign-in returns an access token, the user and a refresh cookie, and records the device", async () => {
  const email = emails.next();
  await signUp({ name: "Ada Obi", email, password: PASSWORD });

  const res = await signIn({ email: email.toUpperCase(), password: PASSWORD }, { "User-Agent": "auth-test/1.0" });
  assert.equal(res.status, 200);
  assert.ok(signedInBody.safeParse(res.body).success, "matches the API docs");
  assert.equal(res.body.tokenType, "Bearer");
  assert.equal(res.body.expiresIn, 900);
  assert.equal(res.body.user.email, email);
  assert.equal(res.body.user.emailVerified, false);
  assert.equal(res.body.user.passwordHash, undefined);

  const claims = verifyAccessToken(res.body.accessToken);
  assert.ok(claims);
  assert.equal(claims.userId, res.body.user.id);
  assert.equal(claims.staff, false);

  const session = await db.session.findUniqueOrThrow({ where: { id: claims.sessionId } });
  assert.equal(session.userId, res.body.user.id);
  assert.equal(session.generation, 0);
  assert.equal(session.userAgent, "auth-test/1.0");
  assert.ok(session.ipAddress, "the IP address is recorded");
  const days = (session.expiresAt.getTime() - Date.now()) / 86_400_000;
  assert.ok(days > 29.9 && days <= 30, `expires in 30 days (${days})`);

  const cookie = refreshCookie(res);
  assert.ok(cookie, "sets the refresh cookie");
  assert.ok(cookie.value.startsWith(`${session.id}.0.`));
  assert.ok(cookie.attrs.has("httponly"), "HttpOnly");
  assert.ok(cookie.attrs.has("secure"), "Secure");
  assert.equal(cookie.attrs.get("samesite"), "Strict");
  assert.equal(cookie.attrs.get("path"), "/v1/auth/refresh");
  assert.equal(cookie.attrs.get("max-age"), String(30 * 24 * 60 * 60));
});

test("a wrong password and an unknown email get the same answer", async () => {
  const email = emails.next();
  await signUp({ name: "Ada Obi", email, password: PASSWORD });

  const wrong = await signIn({ email, password: "wrong password here" });
  const unknown = await signIn({ email: emails.next(), password: PASSWORD });
  for (const res of [wrong, unknown]) {
    assert.equal(res.status, 401);
    assert.equal(res.body.error.code, "INVALID_CREDENTIALS");
    assert.equal(res.body.error.message, "Wrong email or password");
    assert.ok(errorBody.safeParse(res.body).success);
    assert.equal(refreshCookie(res), null, "no cookie");
  }
});

test("suspended, banned and staff accounts can't sign in, and say so only to the right password", async () => {
  const email = emails.next();
  await signUp({ name: "Ada Obi", email, password: PASSWORD });

  for (const status of ["suspended", "banned"] as const) {
    await db.user.update({ where: { email }, data: { status } });
    const res = await signIn({ email, password: PASSWORD });
    assert.equal(res.status, 403);
    assert.equal(res.body.error.code, "ACCOUNT_DISABLED");
    assert.equal(res.body.error.message, `This account is ${status}`);
    assert.equal((await signIn({ email, password: "wrong password here" })).status, 401);
  }

  await db.user.update({ where: { email }, data: { status: "active", kind: "staff" } });
  const staff = await signIn({ email, password: PASSWORD });
  assert.equal(staff.status, 403);
  assert.equal(staff.body.error.code, "FORBIDDEN");

  const user = await db.user.findUniqueOrThrow({ where: { email } });
  assert.equal(await db.session.count({ where: { userId: user.id } }), 0, "no session was started");
});
