import assert from "node:assert/strict";
import { after, test } from "node:test";
import { db } from "../src/lib/db.js";
import { jobTeamBody } from "../src/schemas/job-team.schema.js";
import { call, startApi, testEmails, type Reply } from "./api.js";
import { ownerWithCompany, signedInMember } from "./team.js";

// A job's team: who the lead puts on it, what the team sees, and who leaves it when.

const api = startApi();
const emails = testEmails("job-team");
const accountIds: string[] = [];

after(async () => {
  await api.close();
  await db.hiringAccount.deleteMany({ where: { id: { in: accountIds } } });
  await db.user.deleteMany({ where: { email: { in: emails.all } } });
  await db.$disconnect();
});

const A_V7_ID = "0193f8c4-7a1e-7c3b-9d2e-4f5a6b7c8d9e";
const fieldOf = (res: Reply) => res.body?.error?.details?.[0]?.field as string | undefined;
const teamOf = (res: Reply) => jobTeamBody.parse(res.body).data;

test("a job's lead chooses its team; the team sees the job but doesn't edit it", async () => {
  const { owner, accountId } = await ownerWithCompany(api.base, emails, accountIds);
  const lead = await signedInMember(api.base, emails, accountId, "lead_hiring_manager");
  const otherLead = await signedInMember(api.base, emails, accountId, "lead_hiring_manager");
  const member = await signedInMember(api.base, emails, accountId, "team_member");
  const outsider = await signedInMember(api.base, emails, accountId, "team_member");
  const created = await call(api.base, `/v1/accounts/${accountId}/jobs`, { token: lead.accessToken, body: { title: "Accountant" } });
  assert.equal(created.status, 201);
  const jobPath = `/v1/accounts/${accountId}/jobs/${created.body.id}`;
  const listPath = `/v1/accounts/${accountId}/jobs`;

  assert.equal((await call(api.base, jobPath, { token: member.accessToken })).status, 404, "not on the team yet");

  let res = await call(api.base, `${jobPath}/team`, {
    method: "PUT",
    token: lead.accessToken,
    body: { memberIds: [member.membershipId, otherLead.membershipId] },
  });
  assert.equal(res.status, 200);
  assert.deepEqual(teamOf(res), [
    { memberId: otherLead.membershipId, name: "Member lead_hiring_manager", role: "lead_hiring_manager" },
    { memberId: member.membershipId, name: "Member team_member", role: "team_member" },
  ]);

  for (const who of [member, otherLead]) {
    for (const path of [jobPath, `${jobPath}/stages`, `${jobPath}/questions`, `${jobPath}/team`]) {
      assert.equal((await call(api.base, path, { token: who.accessToken })).status, 200, `the team sees ${path}`);
    }
    const list = await call(api.base, listPath, { token: who.accessToken });
    assert.deepEqual(list.body.data.map((j: { id: string }) => j.id), [created.body.id], "and lists it");
    assert.equal(list.body.data[0].canEdit, false, "but can't edit it");
    assert.equal((await call(api.base, jobPath, { token: who.accessToken })).body.canEdit, false);
  }
  assert.equal((await call(api.base, jobPath, { token: lead.accessToken })).body.canEdit, true, "the lead can");
  assert.equal((await call(api.base, jobPath, { token: owner.accessToken })).body.canEdit, true, "and the owner");
  assert.equal((await call(api.base, jobPath, { token: outsider.accessToken })).status, 404, "others don't");
  assert.deepEqual((await call(api.base, listPath, { token: outsider.accessToken })).body.data, []);

  assert.equal((await call(api.base, jobPath, { method: "PATCH", token: member.accessToken, body: { title: "X" } })).status, 403);
  for (const [method, path, body] of [
    ["PATCH", jobPath, { title: "Senior accountant" }],
    ["DELETE", jobPath, undefined],
    ["POST", `${jobPath}/stages`, { name: "Reference check", type: "other" }],
    ["PUT", `${jobPath}/questions`, { questions: [] }],
    ["PUT", `${jobPath}/team`, { memberIds: [] }],
  ] as const) {
    const reply = await call(api.base, path, { method, token: otherLead.accessToken, body });
    assert.equal(reply.status, 403, `a lead on the team doesn't ${method} ${path}`);
    assert.equal(reply.body.error.code, "FORBIDDEN");
  }

  // Handing the job to a lead on its team takes them off it: they edit it now.
  res = await call(api.base, jobPath, { method: "PATCH", token: owner.accessToken, body: { leadId: otherLead.membershipId } });
  assert.equal(res.status, 200);
  assert.deepEqual(teamOf(await call(api.base, `${jobPath}/team`, { token: owner.accessToken })).map((m) => m.memberId), [member.membershipId]);
  assert.equal((await call(api.base, jobPath, { method: "PATCH", token: otherLead.accessToken, body: { title: "Senior accountant" } })).status, 200);
});

test("only team members and lead hiring managers in the account go on a team, and they leave it when they go", async () => {
  const { owner, accountId } = await ownerWithCompany(api.base, emails, accountIds);
  const other = await ownerWithCompany(api.base, emails, accountIds);
  const admin = await signedInMember(api.base, emails, accountId, "admin");
  const member = await signedInMember(api.base, emails, accountId, "team_member");
  const leaver = await signedInMember(api.base, emails, accountId, "team_member");
  const elsewhere = await signedInMember(api.base, emails, other.accountId, "team_member");
  const token = owner.accessToken;
  const created = await call(api.base, `/v1/accounts/${accountId}/jobs`, { token, body: { title: "Cashier" } });
  assert.equal(created.status, 201);
  const teamPath = `/v1/accounts/${accountId}/jobs/${created.body.id}/team`;
  const ownerMembership = await db.membership.findFirstOrThrow({ where: { accountId, role: "owner" } });

  const fakeIds = Array.from({ length: 51 }, (_, i) => `0193f8c4-7a1e-7c3b-9d2e-4f5a6b7c${i.toString(16).padStart(4, "0")}`);
  for (const [memberIds, field] of [
    [[admin.membershipId], "memberIds.0"],
    [[member.membershipId, ownerMembership.id], "memberIds.1"],
    [[elsewhere.membershipId], "memberIds.0"],
    [[A_V7_ID], "memberIds.0"],
    [[member.membershipId, member.membershipId], "memberIds.1"],
    [fakeIds, "memberIds"],
  ] as const) {
    const res = await call(api.base, teamPath, { method: "PUT", token, body: { memberIds } });
    assert.equal(res.status, 400, field);
    assert.equal(fieldOf(res), field, JSON.stringify(memberIds).slice(0, 80));
  }
  assert.deepEqual(teamOf(await call(api.base, teamPath, { token })), [], "nothing changed");

  const jobId = created.body.id as string;
  const lead = await db.job.findUniqueOrThrow({ where: { id: jobId }, select: { leadId: true } });
  for (const membershipId of [admin.membershipId, elsewhere.membershipId, lead.leadId]) {
    await assert.rejects(db.jobTeamMember.create({ data: { jobId, membershipId } }), /team is team members and lead hiring managers/);
  }

  const res = await call(api.base, teamPath, { method: "PUT", token, body: { memberIds: [member.membershipId, leaver.membershipId] } });
  assert.equal(res.status, 200);
  assert.equal(teamOf(res).length, 2);

  const promoted = await call(api.base, `/v1/accounts/${accountId}/members/${member.membershipId}`, { method: "PATCH", token, body: { role: "admin" } });
  assert.equal(promoted.status, 200);
  assert.deepEqual(teamOf(await call(api.base, teamPath, { token })).map((m) => m.memberId), [leaver.membershipId], "an admin leaves every team");
  const removed = await call(api.base, `/v1/accounts/${accountId}/members/${leaver.membershipId}`, { method: "DELETE", token });
  assert.equal(removed.status, 204);
  assert.deepEqual(teamOf(await call(api.base, teamPath, { token })), [], "a removed member leaves every team");
});
