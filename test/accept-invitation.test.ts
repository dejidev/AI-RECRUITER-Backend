import assert from "node:assert/strict";
import { after, test } from "node:test";
import { db } from "../src/lib/db.js";
import { accountBody } from "../src/schemas/accounts.schema.js";
import { invitationPreviewBody } from "../src/schemas/team.schema.js";
import { sendInvitationEmail } from "../src/services/invitations.service.js";
import { emailSender, MemorySender } from "../src/lib/email.js";
import { call, startApi, testEmails } from "./api.js";
import { deleteTestRoles, staffUser } from "./staff.js";
import { confirmEmail, ownerWithCompany, signedInAs } from "./team.js";

// Answering an invitation from its link: seeing it, accepting, declining.

const api = startApi();
const emails = testEmails("accept-invitation");
const accountIds: string[] = [];
assert.ok(emailSender instanceof MemorySender, "the tests run with EMAIL_DRIVER=memory");
const outbox = emailSender;

after(async () => {
  await api.close();
  await db.hiringAccount.deleteMany({ where: { id: { in: accountIds } } });
  await db.user.deleteMany({ where: { email: { in: emails.all } } });
  await deleteTestRoles();
  await db.$disconnect();
});

/** Invites the address, and returns the token from the email's link. */
async function inviteAndRead(accountId: string, accessToken: string, body: Record<string, unknown>) {
  const res = await call(api.base, `/v1/accounts/${accountId}/invitations`, { token: accessToken, body });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  const outcome = await sendInvitationEmail(res.body.id, `job-${res.body.id}`);
  assert.ok(outcome.sent);
  const email = outbox.sent.filter((e) => e.to === body.email).at(-1);
  const token = decodeURIComponent(/\/invitation\?token=([^\s]+)/.exec(email?.text ?? "")?.[1] ?? "");
  return { invitationId: res.body.id as string, token };
}

const answer = (token: string, action: "accept" | "decline", accessToken?: string) =>
  call(api.base, `/v1/invitations/${encodeURIComponent(token)}/${action}`, { method: "POST", ...(accessToken && { token: accessToken }) });

test("done when: an owner invites a lead hiring manager, who invites a team member", async () => {
  const { owner, accountId } = await ownerWithCompany(api.base, emails, accountIds);
  await confirmEmail(owner.userId);

  // The owner invites a lead, who signs up with that address (not yet confirmed) and accepts.
  const leadEmail = emails.next();
  const toLead = await inviteAndRead(accountId, owner.accessToken, { email: leadEmail, role: "lead_hiring_manager" });
  const preview = await call(api.base, `/v1/invitations/${encodeURIComponent(toLead.token)}`);
  assert.equal(preview.status, 200);
  invitationPreviewBody.parse(preview.body);
  assert.deepEqual(
    { account: preview.body.account.name, by: preview.body.invitedBy.name, role: preview.body.role, email: preview.body.email },
    { account: "Team Test Ltd", by: "Ada Obi", role: "lead_hiring_manager", email: leadEmail },
  );
  const lead = await signedInAs(api.base, leadEmail, { verified: false });
  const joined = await answer(toLead.token, "accept", lead.accessToken);
  assert.equal(joined.status, 200, JSON.stringify(joined.body));
  accountBody.parse(joined.body);
  assert.equal(joined.body.id, accountId);
  assert.equal(joined.body.role, "lead_hiring_manager");
  const leadUser = await db.user.findUniqueOrThrow({ where: { id: lead.userId } });
  assert.ok(leadUser.emailVerifiedAt, "accepting the emailed link confirms the address");

  // The lead invites a team member, who joins the lead's team.
  const memberEmail = emails.next();
  const toMember = await inviteAndRead(accountId, lead.accessToken, { email: memberEmail, role: "team_member" });
  const member = await signedInAs(api.base, memberEmail);
  assert.equal((await answer(toMember.token, "accept", member.accessToken)).status, 200);

  const list = await call(api.base, `/v1/accounts/${accountId}/members`, { token: member.accessToken });
  const byUser = new Map(list.body.data.map((m: { userId: string }) => [m.userId, m]));
  const leadMember = byUser.get(lead.userId) as { id: string; role: string };
  assert.equal(leadMember.role, "lead_hiring_manager");
  assert.deepEqual(byUser.get(member.userId), {
    ...(byUser.get(member.userId) as object),
    role: "team_member",
    leadId: leadMember.id,
  });
  const statuses = await db.invitation.findMany({ where: { id: { in: [toLead.invitationId, toMember.invitationId] } } });
  assert.deepEqual(statuses.map((i) => i.status), ["accepted", "accepted"]);
});

test("only the invited address can answer, once, while the invitation is open", async () => {
  const { owner, accountId } = await ownerWithCompany(api.base, emails, accountIds);
  await confirmEmail(owner.userId);
  const email = emails.next();
  const { invitationId, token } = await inviteAndRead(accountId, owner.accessToken, { email, role: "team_member" });

  const someoneElse = await signedInAs(api.base, emails.next());
  const wrong = await answer(token, "accept", someoneElse.accessToken);
  assert.equal(wrong.status, 403);
  assert.match(wrong.body.error.message, /another email address/);
  assert.equal((await answer(token, "accept")).status, 401);
  const [id, sig = ""] = token.split(".");
  for (const bad of ["nonsense", `${id}.${sig.slice(0, -2)}AA`]) {
    assert.equal((await call(api.base, `/v1/invitations/${encodeURIComponent(bad)}`)).status, 404, bad);
  }

  // Declining ends it.
  const invitee = await signedInAs(api.base, email);
  assert.equal((await answer(token, "decline", invitee.accessToken)).status, 204);
  const declined = await call(api.base, `/v1/invitations/${encodeURIComponent(token)}`);
  assert.equal(declined.status, 410);
  assert.equal(declined.body.error.message, "This invitation was declined");
  assert.equal((await answer(token, "accept", invitee.accessToken)).status, 410);
  assert.equal((await db.invitation.findUniqueOrThrow({ where: { id: invitationId } })).status, "declined");

  // Cancelled and expired links end too, and an accepted one works once.
  const again = await inviteAndRead(accountId, owner.accessToken, { email, role: "team_member" });
  // Made a week ago (a database check keeps the expiry after the creation time).
  const weekAgo = new Date(Date.now() - 7 * 24 * 3600_000);
  await db.invitation.update({ where: { id: again.invitationId }, data: { createdAt: weekAgo, expiresAt: new Date(Date.now() - 1000) } });
  const expired = await answer(again.token, "accept", invitee.accessToken);
  assert.equal(expired.status, 410);
  assert.match(expired.body.error.message, /expired/);
  await call(api.base, `/v1/accounts/${accountId}/invitations/${again.invitationId}`, { method: "DELETE", token: owner.accessToken });
  assert.equal((await call(api.base, `/v1/invitations/${encodeURIComponent(again.token)}`)).body.error.message, "This invitation was cancelled");

  const third = await inviteAndRead(accountId, owner.accessToken, { email, role: "admin" });
  assert.equal((await answer(third.token, "accept", invitee.accessToken)).status, 200);
  const twice = await answer(third.token, "accept", invitee.accessToken);
  assert.equal(twice.status, 410);
  assert.equal(twice.body.error.message, "This invitation was accepted already");
});

test("members can't accept again, staff can't join, and a lead who left leaves no lead", async () => {
  const { owner, accountId } = await ownerWithCompany(api.base, emails, accountIds);
  await confirmEmail(owner.userId);

  // Someone who joined some other way since the invitation was sent.
  const email = emails.next();
  const { token } = await inviteAndRead(accountId, owner.accessToken, { email, role: "team_member" });
  const joiner = await signedInAs(api.base, email);
  await db.membership.create({ data: { accountId, userId: joiner.userId, role: "team_member" } });
  assert.equal((await answer(token, "accept", joiner.accessToken)).status, 409);

  const staff = await staffUser(api.base, emails, { permissions: [] });
  const toStaff = await inviteAndRead(accountId, owner.accessToken, { email: staff.email, role: "team_member" });
  const refused = await answer(toStaff.token, "accept", staff.accessToken);
  assert.equal(refused.status, 403);
  assert.match(refused.body.error.message, /Staff accounts/);

  // The lead named in an invitation gets another role before it's accepted.
  const leadUser = await signedInAs(api.base, emails.next());
  const leadMembership = await db.membership.create({ data: { accountId, userId: leadUser.userId, role: "lead_hiring_manager" } });
  const toTeam = emails.next();
  const withLead = await inviteAndRead(accountId, owner.accessToken, { email: toTeam, role: "team_member", leadId: leadMembership.id });
  await db.membership.update({ where: { id: leadMembership.id }, data: { role: "admin" } });
  const newcomer = await signedInAs(api.base, toTeam);
  const joined = await answer(withLead.token, "accept", newcomer.accessToken);
  assert.equal(joined.status, 200);
  const membership = await db.membership.findFirstOrThrow({ where: { accountId, userId: newcomer.userId } });
  assert.equal(membership.leadId, null);
});
