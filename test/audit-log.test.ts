import assert from "node:assert/strict";
import { after, test } from "node:test";
import { db } from "../src/lib/db.js";
import { pageBody } from "../src/lib/pagination.js";
import { auditEntryBody } from "../src/schemas/admin.schema.js";
import { call, signedInUser, startApi, testEmails } from "./api.js";
import { deleteTestRoles, staffUser, turnOnTwoStep } from "./staff.js";

// Reading the audit log: super admins only, newest first, with filters.

const api = startApi();
const emails = testEmails("audit-log");

after(async () => {
  await api.close();
  await db.user.deleteMany({ where: { email: { in: emails.all } } });
  await deleteTestRoles();
  await db.$disconnect();
});

const auditLog = (accessToken: string, query = "") => call(api.base, `/v1/admin/audit-log${query}`, { token: accessToken });
const reset = (accessToken: string, userId: string, reason: string) =>
  call(api.base, `/v1/admin/users/${userId}/reset-two-step`, { token: accessToken, body: { reason } });

async function twoStepMember() {
  const user = await signedInUser(api.base, emails);
  await turnOnTwoStep(api.base, user.accessToken);
  return user;
}

/** A staff member who has reset two members' two-step, and a super admin to read about it. */
async function twoResets() {
  const manager = await staffUser(api.base, emails, { permissions: ["users.manage"] });
  const first = await twoStepMember();
  const second = await twoStepMember();
  assert.equal((await reset(manager.accessToken, first.userId, "First ticket")).status, 204);
  assert.equal((await reset(manager.accessToken, second.userId, "Second ticket")).status, 204);
  const superAdmin = await staffUser(api.base, emails, { superAdmin: true });
  return { manager, first, second, superAdmin };
}

test("super admins read the audit log newest first, by who, what or whom, a page at a time", async () => {
  const { manager, first, second, superAdmin } = await twoResets();
  const res = await auditLog(superAdmin.accessToken, `?actorId=${manager.userId}`);
  assert.equal(res.status, 200);
  assert.ok(pageBody(auditEntryBody).safeParse(res.body).success, JSON.stringify(res.body));
  assert.deepEqual(
    res.body.data.map((e: { reason: string }) => e.reason),
    ["Second ticket", "First ticket"],
  );
  const [latest] = res.body.data;
  assert.equal(latest.actorId, manager.userId);
  assert.deepEqual(latest.actor, { name: "Ada Obi", email: manager.email });
  assert.equal(latest.action, "users.reset-two-step");
  assert.deepEqual(latest.target, { type: "user", id: second.userId });
  assert.equal(latest.details, null);
  assert.ok(latest.ipAddress);
  assert.equal(res.body.nextCursor, null);

  const forFirst = await auditLog(superAdmin.accessToken, `?targetId=${first.userId}`);
  assert.deepEqual(
    forFirst.body.data.map((e: { reason: string }) => e.reason),
    ["First ticket"],
  );
  const byAction = await auditLog(superAdmin.accessToken, `?action=users.reset-two-step&actorId=${manager.userId}`);
  assert.equal(byAction.body.data.length, 2);

  const page1 = await auditLog(superAdmin.accessToken, `?actorId=${manager.userId}&limit=1`);
  assert.equal(page1.body.data[0].reason, "Second ticket");
  assert.ok(page1.body.nextCursor);
  const page2 = await auditLog(superAdmin.accessToken, `?actorId=${manager.userId}&limit=1&cursor=${page1.body.nextCursor}`);
  assert.equal(page2.body.data[0].reason, "First ticket");
  assert.equal(page2.body.nextCursor, null);
});

test("only super admins can read the audit log", async () => {
  const { manager } = await twoResets();
  const everything = await staffUser(api.base, emails, { permissions: ["users.read", "users.manage", "billing.read"] });
  for (const caller of [manager, everything]) {
    const res = await auditLog(caller.accessToken);
    assert.equal(res.status, 403);
    assert.equal(res.body.error.code, "FORBIDDEN");
  }
  const member = await signedInUser(api.base, emails);
  assert.equal((await auditLog(member.accessToken)).status, 403);
});

test("an entry keeps its actor's id when the account is gone, and filters are checked", async () => {
  const { manager, superAdmin } = await twoResets();
  await db.user.delete({ where: { id: manager.userId } });
  const res = await auditLog(superAdmin.accessToken, `?actorId=${manager.userId}`);
  assert.equal(res.body.data.length, 2);
  assert.equal(res.body.data[0].actorId, manager.userId);
  assert.equal(res.body.data[0].actor, null);

  for (const query of ["?action=users.delete", "?actorId=someone", "?targetId=1", "?limit=0"]) {
    assert.equal((await auditLog(superAdmin.accessToken, query)).status, 400, query);
  }
});
