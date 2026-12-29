import assert from "node:assert/strict";
import { after, test } from "node:test";
import {
  ACCOUNT_PERMISSIONS,
  can,
  outranks,
  ROLES_BY_RANK,
  whoCan,
} from "../src/lib/account-permissions.js";
import { db } from "../src/lib/db.js";
import { memberListBody } from "../src/schemas/team.schema.js";
import { call, signedInUser, startApi, testEmails } from "./api.js";
import { addMember, ownerWithCompany, plainUser } from "./team.js";

// The permission map, team members' leads, and the members list.

const api = startApi();
const emails = testEmails("members");
const accountIds: string[] = [];

after(async () => {
  await api.close();
  await db.hiringAccount.deleteMany({ where: { id: { in: accountIds } } });
  await db.user.deleteMany({ where: { email: { in: emails.all } } });
  await db.$disconnect();
});

test("each role can do what the roles below it can, and more", () => {
  for (const permission of ACCOUNT_PERMISSIONS) assert.ok(can("owner", permission), permission);
  for (let i = 1; i < ROLES_BY_RANK.length; i++) {
    const [higher, lower] = [ROLES_BY_RANK[i - 1]!, ROLES_BY_RANK[i]!];
    assert.ok(outranks(higher, lower) && !outranks(lower, higher) && !outranks(lower, lower));
    for (const permission of ACCOUNT_PERMISSIONS) {
      if (can(lower, permission)) assert.ok(can(higher, permission), `${higher} can ${permission}`);
    }
  }
  assert.equal(whoCan("ownership.transfer"), "the owner");
  assert.equal(whoCan("account.edit"), "the owner or an admin");
  assert.equal(whoCan("invitations.send"), "the owner, an admin or a lead hiring manager");
  assert.ok(can("team_member", "members.read") && !can("team_member", "invitations.send"));
  assert.ok(can("lead_hiring_manager", "members.manage") && !can("lead_hiring_manager", "account.edit"));
});

test("any member sees the members, page by page; others get 404", async () => {
  const { owner, accountId } = await ownerWithCompany(api.base, emails, accountIds);
  const lead = await addMember(accountId, (await plainUser(emails, "Lola Lead")).id, "lead_hiring_manager");
  const member = await signedInUser(api.base, emails);
  const membership = await addMember(accountId, member.userId, "team_member", lead.id);

  const res = await call(api.base, `/v1/accounts/${accountId}/members`, { token: member.accessToken });
  assert.equal(res.status, 200);
  memberListBody.parse(res.body);
  assert.deepEqual(
    res.body.data.map((m: { userId: string; role: string; leadId: string | null }) => [m.userId, m.role, m.leadId]),
    [
      [member.userId, "team_member", lead.id],
      [lead.userId, "lead_hiring_manager", null],
      [owner.userId, "owner", null],
    ],
  );
  assert.equal(res.body.data[0].id, membership.id);
  assert.equal(res.body.data[0].email, member.email);

  const first = await call(api.base, `/v1/accounts/${accountId}/members?limit=2`, { token: owner.accessToken });
  assert.equal(first.body.data.length, 2);
  const second = await call(api.base, `/v1/accounts/${accountId}/members?limit=2&cursor=${first.body.nextCursor}`, {
    token: owner.accessToken,
  });
  assert.deepEqual(second.body.data.map((m: { userId: string }) => m.userId), [owner.userId]);
  assert.equal(second.body.nextCursor, null);

  const outsider = await signedInUser(api.base, emails);
  assert.equal((await call(api.base, `/v1/accounts/${accountId}/members`, { token: outsider.accessToken })).status, 404);
  assert.equal((await call(api.base, `/v1/accounts/${accountId}/members`)).status, 401);

  // Routes ask for a permission, and say who has it.
  const patch = await call(api.base, `/v1/accounts/${accountId}`, { method: "PATCH", token: member.accessToken, body: { location: "Yaba" } });
  assert.equal(patch.status, 403);
  assert.equal(patch.body.error.message, "Only the owner or an admin of the hiring account can do this");
});

test("the database keeps leads valid: a lead in the same account, for team members only", async () => {
  const [a, b] = await Promise.all(
    ["Leads A", "Leads B"].map(async (name) => {
      const { id } = await db.hiringAccount.create({ data: { kind: "agency", name }, select: { id: true } });
      accountIds.push(id);
      return id;
    }),
  );
  const users = await Promise.all([1, 2, 3, 4, 5].map(() => plainUser(emails)));
  const [u1, u2, u3, u4, u5] = users.map((u) => u.id) as [string, string, string, string, string];
  const leadA = await addMember(a!, u1, "lead_hiring_manager");
  const leadB = await addMember(b!, u1, "lead_hiring_manager");
  const adminA = await addMember(a!, u2, "admin");

  await assert.rejects(addMember(a!, u3, "team_member", leadB.id), /lead hiring manager in the same account/);
  await assert.rejects(addMember(a!, u3, "team_member", adminA.id), /lead hiring manager in the same account/);
  await assert.rejects(addMember(a!, u3, "admin", leadA.id), /Membership_lead_check/);
  await assert.rejects(
    db.membership.update({ where: { id: adminA.id }, data: { leadId: adminA.id } }),
    /Membership_lead_check|same account/,
  );

  // A lead who gets another role, or leaves, no longer leads anyone.
  const t1 = await addMember(a!, u3, "team_member", leadA.id);
  const t2 = await addMember(a!, u4, "team_member", leadA.id);
  const other = await addMember(b!, u5, "team_member", leadB.id);
  await db.membership.update({ where: { id: leadA.id }, data: { role: "admin" } });
  const after1 = await db.membership.findMany({ where: { id: { in: [t1.id, t2.id, other.id] } }, orderBy: { id: "asc" } });
  assert.deepEqual(after1.map((m) => m.leadId), [null, null, leadB.id]);

  await db.membership.delete({ where: { id: leadB.id } });
  assert.equal((await db.membership.findUniqueOrThrow({ where: { id: other.id } })).leadId, null);
});
