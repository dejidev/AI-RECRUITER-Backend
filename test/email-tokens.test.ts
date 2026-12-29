import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, test } from "node:test";
import { db } from "../src/lib/db.js";
import { hashLinkToken } from "../src/lib/tokens.js";
import { createEmailToken, useEmailToken } from "../src/services/email-tokens.service.js";

// Email link tokens, against the test database. Every user here is deleted after, and
// their tokens with them.

const emails: string[] = [];
async function newUser() {
  const email = `tokens-${randomUUID()}@test.example`;
  emails.push(email);
  return db.user.create({ data: { email, name: "Ada Obi", passwordHash: "salt:key" } });
}

after(async () => {
  await db.user.deleteMany({ where: { email: { in: emails } } });
  await db.$disconnect();
});

test("a token is stored only as its hash, with the address and a 24-hour expiry", async () => {
  const user = await newUser();
  const token = await createEmailToken(user, "verify_email", 24);
  assert.match(token, /^[\w-]{43}$/, "32 random bytes, base64url");

  const rows = await db.emailToken.findMany({ where: { userId: user.id } });
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.tokenHash, hashLinkToken(token));
  assert.notEqual(rows[0]?.tokenHash, token);
  assert.equal(rows[0]?.email, user.email);
  const hours = ((rows[0]?.expiresAt.getTime() ?? 0) - Date.now()) / 3_600_000;
  assert.ok(hours > 23.9 && hours <= 24, `expires in 24 hours (${hours})`);
});

test("a token works once, and using it removes the user's other tokens of that kind", async () => {
  const user = await newUser();
  const older = await createEmailToken(user, "verify_email", 24);
  const newer = await createEmailToken(user, "verify_email", 24);

  assert.deepEqual(await useEmailToken(older, "verify_email"), { userId: user.id, email: user.email, newEmail: null });
  assert.equal(await useEmailToken(older, "verify_email"), null, "used already");
  assert.equal(await useEmailToken(newer, "verify_email"), null, "the newer one went too");
  assert.equal(await db.emailToken.count({ where: { userId: user.id } }), 0);
});

test("used twice at the same moment, a token works for only one of them", async () => {
  const user = await newUser();
  const token = await createEmailToken(user, "verify_email", 24);
  const results = await Promise.all([useEmailToken(token, "verify_email"), useEmailToken(token, "verify_email")]);
  assert.equal(results.filter((r) => r !== null).length, 1);
});

test("unknown, expired, or sent to an address the account no longer has: refused", async () => {
  const user = await newUser();
  assert.equal(await useEmailToken("not-a-real-token", "verify_email"), null);

  const expired = await createEmailToken(user, "verify_email", 24);
  await db.emailToken.update({ where: { tokenHash: hashLinkToken(expired) }, data: { expiresAt: new Date(Date.now() - 1000) } });
  assert.equal(await useEmailToken(expired, "verify_email"), null);

  const oldAddress = await createEmailToken(user, "verify_email", 24);
  const changed = `tokens-${randomUUID()}@test.example`;
  emails.push(changed);
  await db.user.update({ where: { id: user.id }, data: { email: changed } });
  assert.equal(await useEmailToken(oldAddress, "verify_email"), null);
});

test("the database refuses a hash that isn't lowercase hex SHA-256, and tokens go with their user", async () => {
  const user = await newUser();
  const data = { userId: user.id, purpose: "verify_email" as const, email: user.email, expiresAt: new Date() };
  await assert.rejects(
    db.emailToken.create({ data: { ...data, tokenHash: "A".repeat(64) } }),
    (err: Error) => err.message.includes("EmailToken_tokenHash_check"),
  );

  await createEmailToken(user, "verify_email", 24);
  await db.user.delete({ where: { id: user.id } });
  assert.equal(await db.emailToken.count({ where: { userId: user.id } }), 0);
});
