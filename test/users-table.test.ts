import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { after, test } from "node:test";
import { db } from "../src/lib/db.js";
import { id } from "../src/schemas/common.schema.js";

// The User and Session tables and their rules, straight against the test database.
// Every user here has an address at test.example, unique to the test, and is removed after.

const emails: string[] = [];
function newEmail() {
  const email = `user-${randomUUID()}@test.example`;
  emails.push(email);
  return email;
}

after(async () => {
  // Sessions go with their users (ON DELETE CASCADE).
  await db.user.deleteMany({ where: { email: { in: emails } } });
  await db.$disconnect();
});

const fakeUser = (email = newEmail()) => ({ email, name: "Ada Obi", passwordHash: "salt:key" });
const fakeSession = (userId: string) => ({
  userId,
  tokenSecret: randomBytes(32),
  expiresAt: new Date(Date.now() + 60_000),
});

/** Expects the database to refuse the write because of the named check. */
const refused = (write: Promise<unknown>, check: string) =>
  assert.rejects(write, (err: Error) => err.message.includes(check), check);

test("a new user gets a UUIDv7 id, member kind, active status and no verified email", async () => {
  const user = await db.user.create({ data: fakeUser() });
  assert.ok(id.safeParse(user.id).success, `${user.id} is a UUIDv7`);
  assert.equal(user.kind, "member");
  assert.equal(user.status, "active");
  assert.equal(user.emailVerifiedAt, null);
  assert.equal(user.phone, null);
});

test("one address can only have one account", async () => {
  const email = newEmail();
  await db.user.create({ data: fakeUser(email) });
  await assert.rejects(db.user.create({ data: fakeUser(email) }), { code: "P2002" });
});

test("the database refuses emails that aren't trimmed and lowercased, empty names and bad phones", async () => {
  const email = newEmail();
  await refused(db.user.create({ data: fakeUser(email.toUpperCase()) }), "User_email_check");
  await refused(db.user.create({ data: fakeUser(` ${email}`) }), "User_email_check");
  await refused(db.user.create({ data: fakeUser("no-at-sign") }), "User_email_check");
  await refused(db.user.create({ data: { ...fakeUser(), name: "   " } }), "User_name_check");
  await refused(db.user.create({ data: { ...fakeUser(), name: "x".repeat(101) } }), "User_name_check");
  await refused(db.user.create({ data: { ...fakeUser(), phone: "08012345678" } }), "User_phone_check");
  await refused(db.user.create({ data: { ...fakeUser(), phone: "+234 801 234 5678" } }), "User_phone_check");

  const user = await db.user.create({ data: { ...fakeUser(), phone: "+2348012345678" } });
  assert.equal(user.phone, "+2348012345678");
});

test("a session starts at generation 0, needs a 32-byte secret, and goes when its user does", async () => {
  const user = await db.user.create({ data: fakeUser() });
  const session = await db.session.create({
    data: { ...fakeSession(user.id), userAgent: "Firefox", ipAddress: "::ffff:127.0.0.1" },
  });
  assert.ok(id.safeParse(session.id).success, `${session.id} is a UUIDv7`);
  assert.equal(session.generation, 0);
  assert.equal(session.ipAddress, "::ffff:127.0.0.1");

  await refused(
    db.session.create({ data: { ...fakeSession(user.id), tokenSecret: randomBytes(16) } }),
    "Session_tokenSecret_check",
  );
  await refused(
    db.session.create({ data: { ...fakeSession(user.id), userAgent: "x".repeat(513) } }),
    "Session_userAgent_check",
  );
  await assert.rejects(
    db.session.create({ data: { ...fakeSession(user.id), ipAddress: "not an address" } }),
    "the column only takes IP addresses",
  );

  await db.user.delete({ where: { id: user.id } });
  assert.equal(await db.session.count({ where: { id: session.id } }), 0);
});
