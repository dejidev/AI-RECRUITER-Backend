import assert from "node:assert/strict";
import { after, test } from "node:test";
import { db } from "../src/lib/db.js";
import { createEmailToken } from "../src/services/email-tokens.service.js";
import { call, signedInUser, startApi, testEmails } from "./api.js";

// The verification endpoints without the worker: what they refuse. The whole journey,
// with the worker sending the email, is in test/worker.test.ts.

const api = startApi();
const emails = testEmails("verify");

after(async () => {
  await api.close();
  await db.user.deleteMany({ where: { email: { in: emails.all } } });
  await db.$disconnect();
});

const verify = (body: unknown) => call(api.base, "/v1/auth/verify-email", { body });

test("verify-email refuses a missing, junk or expired token", async () => {
  for (const body of [{}, { token: "" }, { token: "x".repeat(257) }, { token: 123 }]) {
    const res = await verify(body);
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.equal(res.body.error.code, "VALIDATION_FAILED");
  }
  const junk = await verify({ token: "not-a-real-token" });
  assert.equal(junk.status, 400);
  assert.equal(junk.body.error.code, "INVALID_TOKEN");

  const me = await signedInUser(api.base, emails);
  const user = await db.user.findUniqueOrThrow({ where: { id: me.userId } });
  const token = await createEmailToken(user, "verify_email", 24);
  await db.emailToken.updateMany({ where: { userId: me.userId }, data: { expiresAt: new Date(Date.now() - 1000) } });
  assert.equal((await verify({ token })).body.error.code, "INVALID_TOKEN");
  assert.equal((await db.user.findUniqueOrThrow({ where: { id: me.userId } })).emailVerifiedAt, null);
});

test("a link sent to an old address doesn't confirm the new one", async () => {
  const me = await signedInUser(api.base, emails);
  const user = await db.user.findUniqueOrThrow({ where: { id: me.userId } });
  const token = await createEmailToken(user, "verify_email", 24);
  await db.user.update({ where: { id: me.userId }, data: { email: emails.next() } });

  assert.equal((await verify({ token })).body.error.code, "INVALID_TOKEN");
  assert.equal((await db.user.findUniqueOrThrow({ where: { id: me.userId } })).emailVerifiedAt, null);
});

test("asking for a new link needs sign-in", async () => {
  const res = await call(api.base, "/v1/auth/verify-email/resend", { method: "POST" });
  assert.equal(res.status, 401);
  assert.equal(res.body.error.code, "UNAUTHENTICATED");
});
