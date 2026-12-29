import assert from "node:assert/strict";
import { after, test } from "node:test";
import { db } from "../src/lib/db.js";
import { memberBody } from "../src/schemas/team.schema.js";
import { call, startApi, testEmails } from "./api.js";
import { addMember, confirmEmail, ownerWithCompany, plainUser, signedInMember } from "./team.js";

// Changing members' roles and leads, removing members, and leaving.

const api = startApi();
const emails = testEmails("manage-members");
const accountIds: string[] = [];

after(async () => {
  await api.close();
  await db.hiringAccount.deleteMany({ where: { id: { in: accountIds } } });
  await db.user.deleteMany({ where: { email: { in: emails.all } } });
  await db.$disconnect();
});

const patch = (accountId: string, memberId: string, token: string, body: Record<string, unknown>) =>
  call(api.base, `/v1/accounts/${accountId}/members/${memberId}`, { method: "PATCH", token, body });
const remove = (accountId: string, memberId: string, token: string) =>
  call(api.base, `/v1/accounts/${accountId}/members/${memberId}`, { method: "DELETE", token });

test("members change the roles and leads of those ranked below them; leads only their own team", async () => {
  const { owner, accountId } = await ownerWithCompany(api.base, emails, accountIds);
  const ownerMembership = await db.membership.findFirstOrThrow({ where: { accountId, userId: owner.userId } });
  const admin = await signedInMember(api.base, emails, accountId, "admin");
  const lead = await signedInMember(api.base, emails, accountId, "lead_hiring_manager");
  const otherLead = await addMember(accountId, (await plainUser(emails)).id, "lead_hiring_manager");
  const t1 = await addMember(accountId, (await plainUser(emails)).id, "team_member", lead.membershipId);
  const t2 = await addMember(accountId, (await plainUser(emails)).id, "team_member");

  const promoted = await patch(accountId, t1.id, admin.accessToken, { role: "lead_hiring_manager" });
  assert.equal(promoted.status, 200);
  memberBody.parse(promoted.body);
  assert.deepEqual([promoted.body.role, promoted.body.leadId], ["lead_hiring_manager", null]);

  const tooHigh = await patch(accountId, t2.id, admin.accessToken, { role: "admin" });
  assert.equal(tooHigh.status, 403);
  assert.equal(tooHigh.body.error.message, "You can give only roles below your own");
  assert.equal((await patch(accountId, ownerMembership.id, admin.accessToken, { role: "team_member" })).status, 403);
  assert.equal((await patch(accountId, admin.membershipId, admin.accessToken, { role: "team_member" })).status, 403, "not yourself");
  assert.equal((await patch(accountId, t2.id, admin.accessToken, { role: "owner" })).status, 400);
  assert.equal((await patch(accountId, t2.id, admin.accessToken, {})).status, 400);

  assert.equal((await patch(accountId, t2.id, admin.accessToken, { leadId: lead.membershipId })).body.leadId, lead.membershipId);
  const notALead = await patch(accountId, t2.id, admin.accessToken, { leadId: admin.membershipId });
  assert.equal(notALead.status, 400);
  assert.equal(notALead.body.error.details[0].field, "leadId");

  // A lead hands their own team member to another lead, and then can't manage them.
  assert.equal((await patch(accountId, t2.id, lead.accessToken, { role: "admin" })).status, 403);
  assert.equal((await patch(accountId, t2.id, lead.accessToken, { leadId: otherLead.id })).body.leadId, otherLead.id);
  const notTheirs = await patch(accountId, t2.id, lead.accessToken, { leadId: null });
  assert.equal(notTheirs.status, 403);
  assert.equal(notTheirs.body.error.message, "Lead hiring managers manage only their own team members");

  // A lower role cancels the pending invitations it could no longer send.
  await confirmEmail(admin.userId);
  const invitationPath = `/v1/accounts/${accountId}/invitations`;
  const toLead = await call(api.base, invitationPath, { token: admin.accessToken, body: { email: emails.next(), role: "lead_hiring_manager" } });
  const toMember = await call(api.base, invitationPath, { token: admin.accessToken, body: { email: emails.next(), role: "team_member" } });
  assert.equal((await patch(accountId, admin.membershipId, owner.accessToken, { role: "lead_hiring_manager" })).status, 200);
  const statuses = await db.invitation.findMany({ where: { id: { in: [toLead.body.id, toMember.body.id] } }, orderBy: { id: "asc" } });
  assert.deepEqual(statuses.map((i) => i.status), ["cancelled", "pending"]);

  const byMember = await patch(accountId, t2.id, (await signedInMember(api.base, emails, accountId, "team_member")).accessToken, { leadId: null });
  assert.equal(byMember.status, 403);
  assert.equal((await patch(accountId, "0193f8c4-7a1e-7c3b-9d2e-4f5a6b7c8d9e", owner.accessToken, { leadId: null })).status, 404);
});

test("removing a member, and leaving, end access at once; the owner can do neither", async () => {
  const { owner, accountId } = await ownerWithCompany(api.base, emails, accountIds);
  const ownerMembership = await db.membership.findFirstOrThrow({ where: { accountId, userId: owner.userId } });
  const admin = await signedInMember(api.base, emails, accountId, "admin");
  const lead = await signedInMember(api.base, emails, accountId, "lead_hiring_manager");
  const own = await addMember(accountId, (await plainUser(emails)).id, "team_member", lead.membershipId);
  const kept = await addMember(accountId, (await plainUser(emails)).id, "team_member", lead.membershipId);
  const other = await addMember(accountId, (await plainUser(emails)).id, "team_member");

  assert.equal((await remove(accountId, other.id, lead.accessToken)).status, 403, "not the lead's");
  assert.equal((await remove(accountId, own.id, lead.accessToken)).status, 204);
  assert.equal(await db.membership.count({ where: { id: own.id } }), 0);

  // The lead's invitations go with them; their team stays, without a lead.
  await confirmEmail(lead.userId);
  const sent = await call(api.base, `/v1/accounts/${accountId}/invitations`, { token: lead.accessToken, body: { email: emails.next(), role: "team_member" } });
  assert.equal(sent.status, 201);
  assert.equal((await remove(accountId, lead.membershipId, admin.accessToken)).status, 204);
  assert.equal((await call(api.base, `/v1/accounts/${accountId}`, { token: lead.accessToken })).status, 404, "access ends at once");
  assert.equal((await db.membership.findUniqueOrThrow({ where: { id: kept.id } })).leadId, null);
  assert.equal(await db.invitation.count({ where: { id: sent.body.id } }), 0);

  assert.equal((await remove(accountId, ownerMembership.id, admin.accessToken)).status, 403);

  const leave = (token: string) => call(api.base, `/v1/accounts/${accountId}/leave`, { method: "POST", token });
  const ownerLeaves = await leave(owner.accessToken);
  assert.equal(ownerLeaves.status, 409);
  assert.match(ownerLeaves.body.error.message, /Transfer ownership/);
  assert.equal((await leave(admin.accessToken)).status, 204);
  assert.equal((await call(api.base, `/v1/accounts/${accountId}/members`, { token: admin.accessToken })).status, 404);
  assert.equal((await leave(admin.accessToken)).status, 404, "not a member any more");
});
