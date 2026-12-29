import assert from "node:assert/strict";
import { after, test } from "node:test";
import { db } from "../src/lib/db.js";
import { emailSender, MemorySender } from "../src/lib/email.js";
import { sendTwoStepEmail } from "../src/services/account-emails.service.js";
import { call, signedInUser, signIn, startApi, testEmails } from "./api.js";
import { deleteTestRoles, staffUser, turnOnTwoStep } from "./staff.js";

// Staff turning off a locked-out user's two-step verification, and the audit log it writes.

const api = startApi();
const emails = testEmails("reset-two-step");
assert.ok(emailSender instanceof MemorySender, "the tests run with EMAIL_DRIVER=memory");
const outbox = emailSender;

after(async () => {
  await api.close();
  await db.user.deleteMany({ where: { email: { in: emails.all } } });
  await deleteTestRoles();
  await db.$disconnect();
});

const REASON = "Checked their ID on a video call, ticket 123";
const reset = (accessToken: string, userId: string, body: unknown = { reason: REASON }) =>
  call(api.base, `/v1/admin/users/${userId}/reset-two-step`, { token: accessToken, body });
const auditFor = (userId: string) => db.auditLog.findMany({ where: { targetType: "user", targetId: userId } });
const twoStepOn = async (userId: string) => (await db.user.findUniqueOrThrow({ where: { id: userId } })).twoStepEnabledAt !== null;

async function twoStepMember() {
  const user = await signedInUser(api.base, emails);
  await turnOnTwoStep(api.base, user.accessToken);
  return user;
}

test("staff with users.manage turn off a locked-out user's two-step, and the audit log says who and why", async () => {
  const user = await twoStepMember();
  const staff = await staffUser(api.base, emails, { permissions: ["users.manage"] });
  assert.equal((await reset(staff.accessToken, user.userId)).status, 204);

  const row = await db.user.findUniqueOrThrow({ where: { id: user.userId } });
  assert.deepEqual([row.twoStepEnabledAt, row.twoStepSecret, row.twoStepLastStep], [null, null, null]);
  assert.equal(await db.recoveryCode.count({ where: { userId: user.userId } }), 0);
  assert.equal(await db.session.count({ where: { userId: user.userId } }), 0, "signed out everywhere");

  const entries = await auditFor(user.userId);
  assert.equal(entries.length, 1);
  const [entry] = entries;
  assert.equal(entry?.actorId, staff.userId);
  assert.equal(entry?.action, "users.reset-two-step");
  assert.equal(entry?.reason, REASON);
  assert.ok(entry?.ipAddress, "with the staff member's IP address");

  const jobs = await db.$queryRaw<{ data: unknown }[]>`
    SELECT data FROM pgboss.job WHERE name = 'email.two-step' AND data->>'userId' = ${user.userId} AND data->>'event' = 'reset'`;
  assert.equal(jobs.length, 1, "the user is emailed");
  assert.equal((await sendTwoStepEmail(user.userId, "reset", "job-reset")).sent, true);
  const email = outbox.sent.filter((e) => e.to === user.email).at(-1);
  assert.equal(email?.subject, "Our support team turned off two-step verification");
  assert.match(email?.text ?? "", /forgot-password/, "with a way back if it wasn't them");

  const again = await signIn(api.base, user.email);
  assert.ok(again.accessToken, "the password alone signs in now");
});

test("staff without users.manage, and members, can't reset anyone's two-step", async () => {
  const user = await twoStepMember();
  const support = await staffUser(api.base, emails, { permissions: ["users.read", "users.support"] });
  const refused = await reset(support.accessToken, user.userId);
  assert.equal(refused.status, 403);
  assert.equal(refused.body.error.code, "FORBIDDEN");
  const member = await signedInUser(api.base, emails);
  assert.equal((await reset(member.accessToken, user.userId)).status, 403);
  assert.equal(await twoStepOn(user.userId), true);
  assert.deepEqual(await auditFor(user.userId), []);
});

test("only a super admin resets a staff member's two-step, and nobody their own", async () => {
  const manager = await staffUser(api.base, emails, { permissions: ["users.manage"] });
  const colleague = await staffUser(api.base, emails, { permissions: ["users.read"] });
  assert.equal((await reset(manager.accessToken, colleague.userId)).status, 403);
  assert.equal((await reset(manager.accessToken, manager.userId)).status, 403);
  const superAdmin = await staffUser(api.base, emails, { superAdmin: true });
  assert.equal((await reset(superAdmin.accessToken, superAdmin.userId)).status, 403);
  assert.equal(await twoStepOn(colleague.userId), true);

  assert.equal((await reset(superAdmin.accessToken, colleague.userId)).status, 204);
  assert.equal(await twoStepOn(colleague.userId), false);
  const back = await signIn(api.base, colleague.email);
  const closed = await call(api.base, "/v1/admin/me", { token: back.accessToken });
  assert.equal(closed.body.error.code, "TWO_STEP_REQUIRED", "staff tools wait until it's on again");
});

test("a reason is needed, and unknown users and users with two-step off are refused", async () => {
  const staff = await staffUser(api.base, emails, { permissions: ["users.manage"] });
  const user = await twoStepMember();
  for (const body of [{}, { reason: "   " }, { reason: "x".repeat(1001) }, { reason: REASON, extra: true }]) {
    const res = await reset(staff.accessToken, user.userId, body);
    assert.equal(res.status, 400, JSON.stringify(body));
  }
  assert.equal((await reset(staff.accessToken, "not-an-id")).status, 400);
  assert.equal((await reset(staff.accessToken, "0193f8c4-7a1e-7c3b-9d2e-4f5a6b7c8d9e")).status, 404);
  const withoutTwoStep = await signedInUser(api.base, emails);
  assert.equal((await reset(staff.accessToken, withoutTwoStep.userId)).status, 409);
  assert.equal(await twoStepOn(user.userId), true);
  assert.deepEqual(await auditFor(user.userId), [], "refusals record nothing");
});

test("the audit log can't be changed or deleted, and outlives the people in it", async () => {
  const user = await twoStepMember();
  const staff = await staffUser(api.base, emails, { permissions: ["users.manage"] });
  assert.equal((await reset(staff.accessToken, user.userId)).status, 204);
  const [entry] = await auditFor(user.userId);
  assert.ok(entry);
  await assert.rejects(db.auditLog.update({ where: { id: entry.id }, data: { reason: "something else" } }), "no changes");
  await assert.rejects(db.auditLog.delete({ where: { id: entry.id } }), "no deletes");
  await assert.rejects(db.$executeRawUnsafe(`TRUNCATE "AuditLog"`), "no emptying");

  await db.user.deleteMany({ where: { id: { in: [user.userId, staff.userId] } } });
  const kept = await db.auditLog.findUnique({ where: { id: entry.id } });
  assert.equal(kept?.actorId, staff.userId);
  assert.equal(kept?.targetId, user.userId);

  await assert.rejects(db.auditLog.create({ data: { action: "Reset Two Step" } }), "actions are named area.action");
  await assert.rejects(db.auditLog.create({ data: { action: "users.reset-two-step", targetType: "user" } }), "a target has an id");
  await assert.rejects(db.auditLog.create({ data: { action: "users.reset-two-step", reason: "" } }), "a reason isn't empty");
});
