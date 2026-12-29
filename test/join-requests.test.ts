import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, test } from "node:test";
import { db } from "../src/lib/db.js";
import { emailSender, MemorySender } from "../src/lib/email.js";
import { invitationToken } from "../src/lib/tokens.js";
import { joinRequestListBody, myJoinRequestBody, myJoinRequestListBody } from "../src/schemas/join-requests.schema.js";
import {
  MAX_PENDING_PER_USER,
  sendJoinRequestAnsweredEmail,
  sendJoinRequestEmail,
} from "../src/services/join-requests.service.js";
import { call, startApi, testEmails } from "./api.js";
import { confirmEmail, ownerWithCompany, signedInAs, signedInMember } from "./team.js";

// Asking to join a company or agency, answering, and joining at once by a work email.

const api = startApi();
const emails = testEmails("joining");
// Users whose addresses are at a test company's domain, not test.example.
const atDomains: string[] = [];
const accountIds: string[] = [];
assert.ok(emailSender instanceof MemorySender, "the tests run with EMAIL_DRIVER=memory");
const outbox = emailSender;

after(async () => {
  await api.close();
  await db.hiringAccount.deleteMany({ where: { id: { in: accountIds } } });
  await db.user.deleteMany({ where: { email: { in: [...emails.all, ...atDomains] } } });
  await db.$disconnect();
});

const ask = (accountId: string, token: string, message?: string) =>
  call(api.base, `/v1/accounts/${accountId}/join-requests`, { token, body: message === undefined ? {} : { message } });
const answer = (accountId: string, requestId: string, token: string, verb: "approve" | "reject", body: object = {}) =>
  call(api.base, `/v1/accounts/${accountId}/join-requests/${requestId}/${verb}`, { token, body });

async function queued(name: string, joinRequestId: string) {
  const rows = await db.$queryRaw<{ n: bigint }[]>`
    SELECT count(*) AS n FROM pgboss.job WHERE name = ${name} AND data->>'joinRequestId' = ${joinRequestId}`;
  return Number(rows[0]?.n ?? 0);
}

const sentTo = (address: string) => outbox.sent.filter((e) => e.to === address);

test("people ask to join; the owner and admins approve with a role below their own, or reject", async () => {
  const { owner, accountId } = await ownerWithCompany(api.base, emails, accountIds);
  const admin = await signedInMember(api.base, emails, accountId, "admin");
  const lead = await signedInMember(api.base, emails, accountId, "lead_hiring_manager");
  const member = await signedInMember(api.base, emails, accountId, "team_member");

  const unconfirmed = await signedInAs(api.base, emails.next(), { verified: false });
  const early = await ask(accountId, unconfirmed.accessToken);
  assert.equal(early.status, 403);
  assert.match(early.body.error.message, /Confirm your email address/);

  const askerEmail = emails.next();
  const asker = await signedInAs(api.base, askerEmail, { name: "Ngozi Okafor" });
  const asked = await ask(accountId, asker.accessToken, "  I run payroll at the Ikeja office.  ");
  assert.equal(asked.status, 201, JSON.stringify(asked.body));
  myJoinRequestBody.parse(asked.body);
  assert.equal(asked.body.status, "pending");
  assert.equal(asked.body.message, "I run payroll at the Ikeja office.");
  assert.equal(asked.body.account.id, accountId);
  assert.equal(await queued("email.join-request", asked.body.id), 1);

  assert.match((await ask(accountId, asker.accessToken)).body.error.message, /asked to join this hiring account already/);
  assert.match((await ask(accountId, member.accessToken)).body.error.message, /member of this hiring account already/);
  const individual = await call(api.base, "/v1/accounts", { token: owner.accessToken, body: { kind: "individual", name: "Ada" } });
  accountIds.push(individual.body.id);
  assert.equal((await ask(individual.body.id, asker.accessToken)).status, 404);
  assert.equal((await ask("0193f8c4-7a1e-7c3b-9d2e-4f5a6b7c8d9e", asker.accessToken)).status, 404);

  // The owner and admins are emailed, with the message.
  const result = await sendJoinRequestEmail(asked.body.id, "job-1");
  assert.equal(result.sent, true);
  for (const reviewer of [owner.email, admin.email]) {
    const [email] = sentTo(reviewer).slice(-1);
    assert.ok(email, reviewer);
    assert.equal(email.subject, "Ngozi Okafor asked to join Team Test Ltd on AI Recruiter");
    assert.match(email.text, /I run payroll at the Ikeja office\./);
    assert.match(email.text, new RegExp(askerEmail));
  }
  assert.equal(sentTo(lead.email).length, 0);

  assert.equal((await call(api.base, `/v1/accounts/${accountId}/join-requests`, { token: lead.accessToken })).status, 403);
  const list = await call(api.base, `/v1/accounts/${accountId}/join-requests?status=pending`, { token: admin.accessToken });
  assert.equal(list.status, 200);
  joinRequestListBody.parse(list.body);
  assert.deepEqual(
    list.body.data.map((r: { id: string; user: { email: string } }) => [r.id, r.user.email]),
    [[asked.body.id, askerEmail]],
  );

  const tooHigh = await answer(accountId, asked.body.id, admin.accessToken, "approve", { role: "admin" });
  assert.equal(tooHigh.status, 403);
  const badLead = await answer(accountId, asked.body.id, admin.accessToken, "approve", { role: "lead_hiring_manager", leadId: lead.membershipId });
  assert.equal(badLead.status, 400);
  assert.equal(badLead.body.error.details[0].field, "leadId");

  const approved = await answer(accountId, asked.body.id, admin.accessToken, "approve", { leadId: lead.membershipId });
  assert.equal(approved.status, 200, JSON.stringify(approved.body));
  assert.equal(approved.body.status, "approved");
  assert.equal(approved.body.role, "team_member");
  assert.equal(approved.body.answeredBy.name, "Member admin");
  const joined = await db.membership.findFirstOrThrow({ where: { accountId, userId: asker.userId } });
  assert.equal(joined.role, "team_member");
  assert.equal(joined.leadId, lead.membershipId);
  assert.match((await answer(accountId, asked.body.id, owner.accessToken, "reject")).body.error.message, /approved already/);
  assert.equal(await queued("email.join-request-answered", asked.body.id), 1);
  await sendJoinRequestAnsweredEmail(asked.body.id, "job-2");
  assert.equal(sentTo(askerEmail).at(-1)?.subject, "You're now a team member of Team Test Ltd on AI Recruiter");
  // Answered requests aren't sent to reviewers again.
  assert.deepEqual(await sendJoinRequestEmail(asked.body.id, "job-3"), { sent: false, reason: "the request was approved" });

  // Rejected: they're told, and can ask again a week later.
  const otherEmail = emails.next();
  const other = await signedInAs(api.base, otherEmail);
  const second = await ask(accountId, other.accessToken);
  assert.equal(second.status, 201);
  const rejected = await answer(accountId, second.body.id, owner.accessToken, "reject");
  assert.equal(rejected.status, 200);
  assert.equal(rejected.body.status, "rejected");
  assert.equal(rejected.body.role, null);
  await sendJoinRequestAnsweredEmail(second.body.id, "job-4");
  assert.equal(sentTo(otherEmail).at(-1)?.subject, "Your request to join Team Test Ltd wasn't approved");
  const tooSoon = await ask(accountId, other.accessToken);
  assert.equal(tooSoon.status, 409);
  assert.match(tooSoon.body.error.message, /you can ask again from \d{4}-\d{2}-\d{2}/);
  await db.joinRequest.update({ where: { id: second.body.id }, data: { answeredAt: new Date(Date.now() - 8 * 86_400_000) } });
  assert.equal((await ask(accountId, other.accessToken)).status, 201);
});

test("people see and withdraw their own requests, have at most 10 pending, and an invitation ends theirs", async () => {
  const { owner, accountId } = await ownerWithCompany(api.base, emails, accountIds);
  await confirmEmail(owner.userId);
  const askerEmail = emails.next();
  const asker = await signedInAs(api.base, askerEmail);
  const asked = await ask(accountId, asker.accessToken);
  assert.equal(asked.status, 201);

  const mine = await call(api.base, "/v1/join-requests", { token: asker.accessToken });
  assert.equal(mine.status, 200);
  myJoinRequestListBody.parse(mine.body);
  assert.equal(mine.body.data[0].id, asked.body.id);
  assert.equal(mine.body.data[0].account.name, "Team Test Ltd");

  const stranger = await signedInAs(api.base, emails.next());
  assert.equal((await call(api.base, `/v1/join-requests/${asked.body.id}`, { method: "DELETE", token: stranger.accessToken })).status, 404);
  assert.equal((await call(api.base, `/v1/join-requests/${asked.body.id}`, { method: "DELETE", token: asker.accessToken })).status, 204);
  assert.equal((await call(api.base, `/v1/join-requests/${asked.body.id}`, { method: "DELETE", token: asker.accessToken })).status, 409);
  const cancelled = await call(api.base, "/v1/join-requests?status=cancelled", { token: asker.accessToken });
  assert.deepEqual(cancelled.body.data.map((r: { id: string }) => r.id), [asked.body.id]);
  assert.deepEqual(await sendJoinRequestEmail(asked.body.id, "job-5"), { sent: false, reason: "the request was cancelled" });

  // Accepting an invitation ends a pending request to the same account.
  const again = await ask(accountId, asker.accessToken);
  assert.equal(again.status, 201);
  const invited = await call(api.base, `/v1/accounts/${accountId}/invitations`, {
    token: owner.accessToken,
    body: { email: askerEmail, role: "lead_hiring_manager" },
  });
  assert.equal(invited.status, 201, JSON.stringify(invited.body));
  const accepted = await call(api.base, `/v1/invitations/${invitationToken(invited.body.id)}/accept`, { method: "POST", token: asker.accessToken });
  assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
  assert.equal((await db.joinRequest.findUniqueOrThrow({ where: { id: again.body.id } })).status, "cancelled");

  // Ten pending at most.
  const others = await db.hiringAccount.createManyAndReturn({
    data: Array.from({ length: MAX_PENDING_PER_USER + 1 }, (_, i) => ({ kind: "company" as const, name: `Pending ${i}` })),
    select: { id: true },
  });
  accountIds.push(...others.map((a) => a.id));
  await db.joinRequest.createMany({ data: others.slice(1).map((a) => ({ accountId: a.id, userId: stranger.userId })) });
  const tooMany = await ask(others[0]!.id, stranger.accessToken);
  assert.equal(tooMany.status, 409);
  assert.match(tooMany.body.error.message, /10 requests waiting/);
});

test("done when: a matching work email is approved automatically (a confirmed address at a verified account's domain)", async () => {
  const domain = `join-${randomUUID().slice(0, 8)}.example.ng`;
  const at = (name: string) => {
    const address = `${name}@${domain}`;
    atDomains.push(address);
    return address;
  };
  const boss = await signedInAs(api.base, at("boss"));
  const company = await call(api.base, "/v1/accounts", { token: boss.accessToken, body: { kind: "company", name: "Domain Ltd", website: domain } });
  assert.equal(company.status, 201);
  const accountId = company.body.id as string;
  accountIds.push(accountId);

  // Before the account is verified, anyone could have claimed the domain: a request it is.
  const ada = await signedInAs(api.base, at("ada"), { name: "Ada Obi" });
  const before = await ask(accountId, ada.accessToken);
  assert.equal(before.body.status, "pending");

  const verified = await call(api.base, `/v1/accounts/${accountId}/domain-verification`, { token: boss.accessToken, body: { email: at("boss") } });
  assert.equal(verified.body.status, "verified", JSON.stringify(verified.body));

  // Now the domain shows she works there: she joins, and the old request is closed.
  const joined = await ask(accountId, ada.accessToken, "Ada from accounts");
  assert.equal(joined.status, 201, JSON.stringify(joined.body));
  assert.equal(joined.body.status, "approved");
  assert.equal(joined.body.role, "team_member");
  assert.equal((await db.membership.findFirstOrThrow({ where: { accountId, userId: ada.userId } })).role, "team_member");
  assert.equal((await db.joinRequest.findUniqueOrThrow({ where: { id: before.body.id } })).status, "cancelled");

  // The owner is told who joined, and why.
  await sendJoinRequestEmail(joined.body.id, "job-6");
  const notice = sentTo(at("boss")).at(-1);
  assert.equal(notice?.subject, "Ada Obi joined Domain Ltd on AI Recruiter");
  assert.match(notice!.text, new RegExp(`at ${domain.replace(/\./g, "\\.")}`));

  // A pending invitation to the address is closed when they join.
  const bolaEmail = at("bola");
  const invited = await call(api.base, `/v1/accounts/${accountId}/invitations`, { token: boss.accessToken, body: { email: bolaEmail, role: "admin" } });
  assert.equal(invited.status, 201, JSON.stringify(invited.body));
  const bola = await signedInAs(api.base, bolaEmail);
  assert.equal((await ask(accountId, bola.accessToken)).body.status, "approved");
  assert.equal((await db.invitation.findUniqueOrThrow({ where: { id: invited.body.id } })).status, "cancelled");

  // Not for other domains, subdomains, or unconfirmed addresses.
  for (const email of [emails.next(), at("x").replace("@", "@hr.")]) {
    atDomains.push(email);
    const user = await signedInAs(api.base, email);
    assert.equal((await ask(accountId, user.accessToken)).body.status, "pending", email);
  }
  const unconfirmed = await signedInAs(api.base, at("chike"), { verified: false });
  assert.equal((await ask(accountId, unconfirmed.accessToken)).status, 403);
});
