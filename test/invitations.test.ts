import assert from "node:assert/strict";
import { after, test } from "node:test";
import { db } from "../src/lib/db.js";
import { emailSender, MemorySender } from "../src/lib/email.js";
import { invitationIdOf, invitationToken } from "../src/lib/tokens.js";
import { invitationBody, invitationListBody } from "../src/schemas/team.schema.js";
import { MAX_INVITATIONS_PER_DAY, MAX_PENDING_INVITATIONS, sendInvitationEmail } from "../src/services/invitations.service.js";
import { call, startApi, testEmails } from "./api.js";
import { addMember, confirmEmail, ownerWithCompany, plainUser, signedInMember } from "./team.js";

// Sending invitations: who may invite whom, listing, cancelling, resending, and the email.

const api = startApi();
const emails = testEmails("invitations");
const invitees = testEmails("invitee");
const accountIds: string[] = [];
assert.ok(emailSender instanceof MemorySender, "the tests run with EMAIL_DRIVER=memory");
const outbox = emailSender;

after(async () => {
  await api.close();
  await db.hiringAccount.deleteMany({ where: { id: { in: accountIds } } });
  await db.user.deleteMany({ where: { email: { in: emails.all } } });
  await db.$disconnect();
});

const invite = (accountId: string, token: string, body: Record<string, unknown>) =>
  call(api.base, `/v1/accounts/${accountId}/invitations`, { token, body });

async function queuedFor(invitationId: string) {
  const rows = await db.$queryRaw<{ n: bigint }[]>`
    SELECT count(*) AS n FROM pgboss.job WHERE name = 'email.invitation' AND data->>'invitationId' = ${invitationId}`;
  return Number(rows[0]?.n ?? 0);
}

test("invitation links carry the id and a signature, and nothing else works", () => {
  const id = "0193f8c4-7a1e-7c3b-9d2e-4f5a6b7c8d9e";
  const token = invitationToken(id);
  assert.equal(invitationIdOf(token), id);
  const [, sig = ""] = token.split(".");
  const other = "0193f8c4-7a1e-7c3b-9d2e-4f5a6b7c8d9f";
  for (const bad of [`${other}.${sig}`, `${id}.${sig.slice(0, -1)}A`, `${id}.`, id, "", `${token}.x`, token.toUpperCase()]) {
    assert.equal(invitationIdOf(bad), null, bad);
  }
});

test("members invite people to roles below their own; leads invite team members to their own team", async () => {
  const { owner, accountId } = await ownerWithCompany(api.base, emails, accountIds);
  // Inviting needs a confirmed email.
  const early = await invite(accountId, owner.accessToken, { email: invitees.next(), role: "admin" });
  assert.equal(early.status, 403);
  assert.match(early.body.error.message, /Confirm your email address/);
  await confirmEmail(owner.userId);

  const adminEmail = invitees.next();
  const toAdmin = await invite(accountId, owner.accessToken, { email: ` ${adminEmail.toUpperCase()} `, role: "admin" });
  assert.equal(toAdmin.status, 201, JSON.stringify(toAdmin.body));
  invitationBody.parse(toAdmin.body);
  assert.equal(toAdmin.body.email, adminEmail);
  assert.equal(toAdmin.body.status, "pending");
  assert.equal(toAdmin.body.sendCount, 1);
  assert.equal(await queuedFor(toAdmin.body.id), 1, "the email is queued");
  const week = Date.parse(toAdmin.body.expiresAt) - Date.parse(toAdmin.body.createdAt);
  assert.ok(Math.abs(week - 7 * 24 * 3600_000) < 60_000, "it works for 7 days");

  assert.equal((await invite(accountId, owner.accessToken, { email: invitees.next(), role: "owner" })).status, 400);
  const again = await invite(accountId, owner.accessToken, { email: adminEmail, role: "team_member" });
  assert.equal(again.status, 409, "one pending invitation per address");
  assert.equal((await invite(accountId, owner.accessToken, { email: owner.email, role: "admin" })).status, 409, "a member already");

  const admin = await signedInMember(api.base, emails, accountId, "admin");
  const lead = await signedInMember(api.base, emails, accountId, "lead_hiring_manager");
  const member = await signedInMember(api.base, emails, accountId, "team_member", lead.membershipId);

  assert.equal((await invite(accountId, admin.accessToken, { email: invitees.next(), role: "admin" })).status, 403);
  assert.equal((await invite(accountId, admin.accessToken, { email: invitees.next(), role: "lead_hiring_manager" })).status, 201);
  const withLead = await invite(accountId, admin.accessToken, { email: invitees.next(), role: "team_member", leadId: lead.membershipId });
  assert.equal(withLead.body.leadId, lead.membershipId);
  const badLead = await invite(accountId, admin.accessToken, { email: invitees.next(), role: "team_member", leadId: admin.membershipId });
  assert.equal(badLead.status, 400);
  assert.equal(badLead.body.error.details[0].field, "leadId");
  assert.equal((await invite(accountId, admin.accessToken, { email: invitees.next(), role: "lead_hiring_manager", leadId: lead.membershipId })).status, 400);

  const leadToLead = await invite(accountId, lead.accessToken, { email: invitees.next(), role: "lead_hiring_manager" });
  assert.equal(leadToLead.status, 403);
  assert.equal(leadToLead.body.error.message, "Lead hiring managers can invite only team members");
  const toTeam = await invite(accountId, lead.accessToken, { email: invitees.next(), role: "team_member" });
  assert.equal(toTeam.status, 201);
  assert.equal(toTeam.body.leadId, lead.membershipId, "to the lead's own team");
  assert.equal(toTeam.body.invitedBy.memberId, lead.membershipId);

  const byMember = await invite(accountId, member.accessToken, { email: invitees.next(), role: "team_member" });
  assert.equal(byMember.status, 403);
  assert.equal(byMember.body.error.message, "Only the owner, an admin or a lead hiring manager of the hiring account can do this");

  // Leads see only their own invitations.
  const leadList = await call(api.base, `/v1/accounts/${accountId}/invitations`, { token: lead.accessToken });
  invitationListBody.parse(leadList.body);
  assert.deepEqual(leadList.body.data.map((i: { id: string }) => i.id), [toTeam.body.id]);
  const all = await call(api.base, `/v1/accounts/${accountId}/invitations?status=pending`, { token: owner.accessToken });
  assert.equal(all.body.data.length, 4);
  assert.equal(all.body.data.at(-1).id, toAdmin.body.id, "newest first");

  // Cancelling: invitations to roles below yours, and a lead only their own.
  const base = `/v1/accounts/${accountId}/invitations`;
  assert.equal((await call(api.base, `${base}/${toAdmin.body.id}`, { method: "DELETE", token: admin.accessToken })).status, 403);
  assert.equal((await call(api.base, `${base}/${withLead.body.id}`, { method: "DELETE", token: lead.accessToken })).status, 404);
  assert.equal((await call(api.base, `${base}/${toTeam.body.id}`, { method: "DELETE", token: lead.accessToken })).status, 204);
  assert.equal((await call(api.base, `${base}/${toTeam.body.id}`, { method: "DELETE", token: lead.accessToken })).status, 409);
  const cancelled = await db.invitation.findUniqueOrThrow({ where: { id: toTeam.body.id } });
  assert.equal(cancelled.status, "cancelled");
  assert.ok(cancelled.answeredAt);

  // Individuals' accounts have no team.
  const solo = await call(api.base, "/v1/accounts", { token: owner.accessToken, body: { kind: "individual", name: "Ada" } });
  accountIds.push(solo.body.id);
  assert.equal((await invite(solo.body.id, owner.accessToken, { email: invitees.next(), role: "admin" })).status, 409);
});

test("resending sends the same link again, at most 4 times, 10 minutes apart", async () => {
  const { owner, accountId } = await ownerWithCompany(api.base, emails, accountIds);
  await confirmEmail(owner.userId);
  const email = invitees.next();
  const sent = await invite(accountId, owner.accessToken, { email, role: "team_member" });
  const path = `/v1/accounts/${accountId}/invitations/${sent.body.id}/resend`;

  const soon = await call(api.base, path, { method: "POST", token: owner.accessToken });
  assert.equal(soon.status, 429);
  assert.ok(Number(soon.headers.get("retry-after")) > 500);

  // An expired invitation can be resent, and gets 7 more days.
  const past = new Date(Date.now() - 8 * 24 * 3600_000);
  await db.invitation.update({
    where: { id: sent.body.id },
    data: { createdAt: past, lastSentAt: past, expiresAt: new Date(Date.now() - 3600_000) },
  });
  const resent = await call(api.base, path, { method: "POST", token: owner.accessToken });
  assert.equal(resent.status, 200);
  assert.equal(resent.body.sendCount, 2);
  assert.ok(Date.parse(resent.body.expiresAt) > Date.now() + 6 * 24 * 3600_000);
  assert.equal(await queuedFor(sent.body.id), 2);

  await db.invitation.update({ where: { id: sent.body.id }, data: { lastSentAt: past, sendCount: 4 } });
  assert.equal((await call(api.base, path, { method: "POST", token: owner.accessToken })).status, 409);

  // The email: the same link every time, naming the account and who invited.
  const first = await sendInvitationEmail(sent.body.id, "job-1");
  const second = await sendInvitationEmail(sent.body.id, "job-2");
  assert.ok(first.sent && second.sent);
  const [a, b] = outbox.sent.filter((e) => e.to === email).slice(-2);
  assert.equal(a?.subject, "Ada Obi invited you to join Team Test Ltd on AI Recruiter");
  assert.match(a?.text ?? "", /as a team member/);
  const link = /\/invitation\?token=([^\s]+)/.exec(a?.text ?? "")?.[1];
  assert.equal(invitationIdOf(decodeURIComponent(link ?? "")), sent.body.id);
  assert.equal(a?.text, b?.text);

  await db.invitation.update({ where: { id: sent.body.id }, data: { status: "cancelled", answeredAt: new Date() } });
  assert.deepEqual(await sendInvitationEmail(sent.body.id, "job-3"), { sent: false, reason: "the invitation was cancelled" });
});

test("an account has at most 50 pending invitations and sends at most 100 a day", async () => {
  const { owner, accountId } = await ownerWithCompany(api.base, emails, accountIds);
  await confirmEmail(owner.userId);
  const ownerMembership = await db.membership.findFirstOrThrow({ where: { accountId, userId: owner.userId } });
  const rows = (status: "pending" | "cancelled", n: number) =>
    Array.from({ length: n }, () => ({
      accountId,
      email: invitees.next(),
      role: "team_member" as const,
      invitedById: ownerMembership.id,
      status,
      answeredAt: status === "pending" ? null : new Date(),
      expiresAt: new Date(Date.now() + 3600_000),
    }));

  await db.invitation.createMany({ data: rows("pending", MAX_PENDING_INVITATIONS) });
  assert.equal((await invite(accountId, owner.accessToken, { email: invitees.next(), role: "team_member" })).status, 409);
  await db.invitation.updateMany({ where: { accountId }, data: { status: "cancelled", answeredAt: new Date() } });
  await db.invitation.createMany({ data: rows("cancelled", MAX_INVITATIONS_PER_DAY - MAX_PENDING_INVITATIONS) });
  const tooMany = await invite(accountId, owner.accessToken, { email: invitees.next(), role: "team_member" });
  assert.equal(tooMany.status, 429);
  assert.equal(tooMany.body.error.code, "RATE_LIMITED");
});

test("the database keeps invitations valid", async () => {
  const { id: accountId } = await db.hiringAccount.create({ data: { kind: "agency", name: "Invitation checks" }, select: { id: true } });
  const { id: otherId } = await db.hiringAccount.create({ data: { kind: "agency", name: "Elsewhere" }, select: { id: true } });
  accountIds.push(accountId, otherId);
  const [u1, u2, u3] = await Promise.all([plainUser(emails), plainUser(emails), plainUser(emails)]);
  const owner = await addMember(accountId, u1.id, "owner");
  const lead = await addMember(accountId, u2.id, "lead_hiring_manager");
  const outsider = await addMember(otherId, u3.id, "owner");
  const base = { accountId, role: "team_member" as const, invitedById: owner.id, expiresAt: new Date(Date.now() + 3600_000) };

  await assert.rejects(db.invitation.create({ data: { ...base, email: invitees.next(), role: "owner" } }), /Invitation_role_check/);
  await assert.rejects(db.invitation.create({ data: { ...base, email: "Not@Lower.case" } }), /Invitation_email_check/);
  await assert.rejects(db.invitation.create({ data: { ...base, email: invitees.next(), invitedById: outsider.id } }), /sender must be a member/);
  await assert.rejects(db.invitation.create({ data: { ...base, email: invitees.next(), leadId: owner.id } }), /lead must be a lead/);
  await assert.rejects(db.invitation.create({ data: { ...base, email: invitees.next(), status: "accepted" } }), /Invitation_answer_check/);
  const email = invitees.next();
  const first = await db.invitation.create({ data: { ...base, email, leadId: lead.id } });
  await assert.rejects(db.invitation.create({ data: { ...base, email } }), /Unique constraint|P2002|Invitation_pending_email_key/);

  // A lead who gets another role no longer leads the people they invited.
  await db.membership.update({ where: { id: lead.id }, data: { role: "admin" } });
  assert.equal((await db.invitation.findUniqueOrThrow({ where: { id: first.id } })).leadId, null);
  // Removing the sender removes their invitations.
  await db.membership.delete({ where: { id: owner.id } });
  assert.equal(await db.invitation.count({ where: { id: first.id } }), 0);
});
