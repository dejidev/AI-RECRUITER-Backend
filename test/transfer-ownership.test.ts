import assert from "node:assert/strict";
import { after, test } from "node:test";
import { db } from "../src/lib/db.js";
import { emailSender, MemorySender } from "../src/lib/email.js";
import { memberBody } from "../src/schemas/team.schema.js";
import { MAX_OWNED_ACCOUNTS } from "../src/services/accounts.service.js";
import { sendOwnershipTransferredEmail } from "../src/services/members.service.js";
import { call, startApi, TEST_PASSWORD, testEmails } from "./api.js";
import { addMember, confirmEmail, ownerWithCompany, plainUser, signedInMember } from "./team.js";

// Transferring a hiring account's ownership.

const api = startApi();
const emails = testEmails("transfer-ownership");
const accountIds: string[] = [];
assert.ok(emailSender instanceof MemorySender, "the tests run with EMAIL_DRIVER=memory");
const outbox = emailSender;

after(async () => {
  await api.close();
  await db.hiringAccount.deleteMany({ where: { id: { in: accountIds } } });
  await db.user.deleteMany({ where: { email: { in: emails.all } } });
  await db.$disconnect();
});

const transfer = (accountId: string, token: string, body: Record<string, unknown>) =>
  call(api.base, `/v1/accounts/${accountId}/transfer-ownership`, { token, body });

test("the owner hands the account to another member with their password, and becomes an admin", async () => {
  const { owner, accountId } = await ownerWithCompany(api.base, emails, accountIds);
  const ownerMembership = await db.membership.findFirstOrThrow({ where: { accountId, userId: owner.userId } });
  const admin = await signedInMember(api.base, emails, accountId, "admin");
  const lead = await signedInMember(api.base, emails, accountId, "lead_hiring_manager");
  const teamMember = await addMember(accountId, (await plainUser(emails)).id, "team_member", lead.membershipId);

  await confirmEmail(owner.userId);
  const invitationPath = `/v1/accounts/${accountId}/invitations`;
  const toAdmin = await call(api.base, invitationPath, { token: owner.accessToken, body: { email: emails.next(), role: "admin" } });
  const toMember = await call(api.base, invitationPath, { token: owner.accessToken, body: { email: emails.next(), role: "team_member" } });

  const wrong = await transfer(accountId, owner.accessToken, { memberId: lead.membershipId, password: "not the password" });
  assert.equal(wrong.status, 400);
  assert.equal(wrong.body.error.details[0].field, "password");
  const byAdmin = await transfer(accountId, admin.accessToken, { memberId: lead.membershipId, password: TEST_PASSWORD });
  assert.equal(byAdmin.status, 403);
  assert.equal(byAdmin.body.error.message, "Only the owner of the hiring account can do this");
  assert.equal((await transfer(accountId, owner.accessToken, { memberId: ownerMembership.id, password: TEST_PASSWORD })).status, 409);
  assert.equal(
    (await transfer(accountId, owner.accessToken, { memberId: "0193f8c4-7a1e-7c3b-9d2e-4f5a6b7c8d9e", password: TEST_PASSWORD })).status,
    404,
  );

  const done = await transfer(accountId, owner.accessToken, { memberId: lead.membershipId, password: TEST_PASSWORD });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  memberBody.parse(done.body);
  assert.deepEqual([done.body.userId, done.body.role], [lead.userId, "owner"]);
  const roles = await db.membership.findMany({ where: { id: { in: [ownerMembership.id, teamMember.id] } } });
  assert.equal(roles.find((m) => m.id === ownerMembership.id)?.role, "admin");
  assert.equal(roles.find((m) => m.id === teamMember.id)?.leadId, null, "the new owner leads nobody");

  // The previous owner, now an admin, can't send admin invitations any more.
  const invitations = await db.invitation.findMany({ where: { id: { in: [toAdmin.body.id, toMember.body.id] } } });
  assert.equal(invitations.find((i) => i.id === toAdmin.body.id)?.status, "cancelled");
  assert.equal(invitations.find((i) => i.id === toMember.body.id)?.status, "pending");

  // Each side is emailed.
  const jobs = await db.$queryRaw<{ to: string }[]>`
    SELECT data->>'to' AS "to" FROM pgboss.job WHERE name = 'email.ownership-transferred' AND data->>'accountId' = ${accountId} ORDER BY data->>'to'`;
  assert.deepEqual(jobs.map((j) => j.to), ["new", "previous"]);
  const data = { accountId, previousOwnerId: owner.userId, newOwnerId: lead.userId };
  assert.ok((await sendOwnershipTransferredEmail({ ...data, to: "new" }, "job-new")).sent);
  assert.ok((await sendOwnershipTransferredEmail({ ...data, to: "previous" }, "job-previous")).sent);
  assert.equal(outbox.sent.filter((e) => e.to === lead.email).at(-1)?.subject, "You're now the owner of Team Test Ltd on AI Recruiter");
  const toPrevious = outbox.sent.filter((e) => e.to === owner.email).at(-1);
  assert.equal(toPrevious?.subject, "You made Member lead_hiring_manager the owner of Team Test Ltd");
  assert.match(toPrevious?.text ?? "", /forgot-password/);

  // The new owner is in charge; the previous one can't transfer it again.
  assert.equal((await transfer(accountId, owner.accessToken, { memberId: admin.membershipId, password: TEST_PASSWORD })).status, 403);
  const demote = await call(api.base, `/v1/accounts/${accountId}/members/${ownerMembership.id}`, {
    method: "PATCH",
    token: lead.accessToken,
    body: { role: "team_member" },
  });
  assert.equal(demote.status, 200);
});

test("nobody becomes owner of more than 5 hiring accounts", async () => {
  const { owner, accountId } = await ownerWithCompany(api.base, emails, accountIds);
  const busy = await plainUser(emails);
  const membership = await addMember(accountId, busy.id, "admin");
  for (let i = 0; i < MAX_OWNED_ACCOUNTS; i++) {
    const { id } = await db.hiringAccount.create({
      data: { kind: "agency", name: `Owned ${i}`, members: { create: { userId: busy.id, role: "owner" } } },
      select: { id: true },
    });
    accountIds.push(id);
  }
  const res = await transfer(accountId, owner.accessToken, { memberId: membership.id, password: TEST_PASSWORD });
  assert.equal(res.status, 409);
  assert.match(res.body.error.message, /own 5 hiring accounts/);
});
