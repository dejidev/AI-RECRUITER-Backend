import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, test } from "node:test";
import { db } from "../src/lib/db.js";
import { emailSender, MemorySender } from "../src/lib/email.js";
import { domainCode, domainCodeMatches } from "../src/lib/tokens.js";
import { accountBody, domainVerificationResultBody } from "../src/schemas/accounts.schema.js";
import { MAX_CODE_TRIES, MAX_CODES_PER_DAY, sendDomainCodeEmail } from "../src/services/verification.service.js";
import { call, startApi, testEmails } from "./api.js";
import { ownerWithCompany, signedInAs, signedInMember } from "./team.js";

// Domain verification: a code emailed to an address at the account's domain.

const api = startApi();
const emails = testEmails("domains");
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

/** A domain no other test uses. */
const newDomain = () => `verify-${randomUUID().slice(0, 8)}.example.ng`;

const ask = (accountId: string, token: string, email: string) =>
  call(api.base, `/v1/accounts/${accountId}/domain-verification`, { token, body: { email } });
const confirm = (accountId: string, token: string, code: string) =>
  call(api.base, `/v1/accounts/${accountId}/domain-verification/confirm`, { token, body: { code } });
const setWebsite = (accountId: string, token: string, website: string) =>
  call(api.base, `/v1/accounts/${accountId}`, { method: "PATCH", token, body: { website } });

const latestCode = (accountId: string) =>
  db.domainVerification.findFirstOrThrow({ where: { accountId }, orderBy: { createdAt: "desc" } });

/** The message a 400 gives for one field. */
const fieldMessage = (body: any, field: string) => body.error.details?.find((d: { field: string }) => d.field === field)?.message;

async function queuedFor(verificationId: string) {
  const rows = await db.$queryRaw<{ n: bigint }[]>`
    SELECT count(*) AS n FROM pgboss.job WHERE name = 'email.domain-code' AND data->>'verificationId' = ${verificationId}`;
  return Number(rows[0]?.n ?? 0);
}

test("domain codes are 6 digits worked out from the verification's id", () => {
  const id = "0193f8c4-7a1e-7c3b-9d2e-4f5a6b7c8d9e";
  const code = domainCode(id);
  assert.match(code, /^\d{6}$/);
  assert.equal(domainCode(id), code);
  assert.ok(domainCodeMatches(id, code));
  const wrong = String((Number(code) + 1) % 1_000_000).padStart(6, "0");
  for (const bad of [wrong, code.slice(1), `${code}0`, "", " ".repeat(6)]) assert.equal(domainCodeMatches(id, bad), false, bad);
  assert.notEqual(domainCode("0193f8c4-7a1e-7c3b-9d2e-4f5a6b7c8d9f"), code);
});

test("owners and admins verify a company's domain with a code sent to an address there", async () => {
  const { owner, accountId } = await ownerWithCompany(api.base, emails, accountIds);
  const admin = await signedInMember(api.base, emails, accountId, "admin");
  const member = await signedInMember(api.base, emails, accountId, "team_member");
  const domain = newDomain();

  const noWebsite = await ask(accountId, owner.accessToken, `hr@${domain}`);
  assert.equal(noWebsite.status, 409);
  assert.match(noWebsite.body.error.message, /Add the company's website/);
  assert.equal((await setWebsite(accountId, owner.accessToken, `https://www.${domain}/careers`)).status, 200);

  const notAllowed = await ask(accountId, member.accessToken, `hr@${domain}`);
  assert.equal(notAllowed.status, 403);
  assert.match(notAllowed.body.error.message, /the owner or an admin/);

  // Exactly the domain: not a subdomain, and not a look-alike.
  for (const email of [`hr@mail.${domain}`, `hr@${domain}.evil.ng`, "hr@gmail.com"]) {
    const wrong = await ask(accountId, admin.accessToken, email);
    assert.equal(wrong.status, 400, email);
    assert.equal(fieldMessage(wrong.body, "email"), `must be an address at ${domain}`);
  }

  const sent = await ask(accountId, admin.accessToken, ` HR@${domain.toUpperCase()} `);
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  domainVerificationResultBody.parse(sent.body);
  assert.equal(sent.body.status, "code_sent");
  assert.equal(sent.body.email, `hr@${domain}`);
  const row = await latestCode(accountId);
  assert.equal(row.requestedById, admin.userId);
  assert.equal(await queuedFor(row.id), 1);

  const again = await ask(accountId, admin.accessToken, `hr@${domain}`);
  assert.equal(again.status, 429);
  assert.equal(again.body.error.code, "RATE_LIMITED");

  // The job sends the code, and the code is the one the id gives.
  assert.deepEqual(await sendDomainCodeEmail(row.id, "job-1"), { sent: true, emailId: outbox.sent.at(-1)?.id });
  const email = outbox.sent.at(-1)!;
  assert.equal(email.to, `hr@${domain}`);
  assert.equal(email.subject, `${domainCode(row.id)} is your code to verify ${domain} on AI Recruiter`);
  assert.match(email.text, /Member admin/);

  const wrongCode = String((Number(domainCode(row.id)) + 1) % 1_000_000).padStart(6, "0");
  const wrong = await confirm(accountId, owner.accessToken, wrongCode);
  assert.equal(wrong.status, 400);
  assert.equal(fieldMessage(wrong.body, "code"), "is wrong");
  assert.equal((await latestCode(accountId)).attempts, 1);
  assert.equal((await confirm(accountId, member.accessToken, domainCode(row.id))).status, 403);

  const verified = await confirm(accountId, owner.accessToken, domainCode(row.id));
  assert.equal(verified.status, 200, JSON.stringify(verified.body));
  accountBody.parse(verified.body);
  assert.equal(verified.body.verification, "domain");
  assert.ok(verified.body.verifiedAt);
  assert.equal(verified.body.role, "owner");

  assert.deepEqual(await sendDomainCodeEmail(row.id, "job-2"), { sent: false, reason: "the account was verified already" });
  const twice = await ask(accountId, owner.accessToken, `hr@${domain}`);
  assert.equal(twice.status, 409);
  assert.match(twice.body.error.message, /verified by its domain already/);

  // Other changes keep it verified; a new domain needs verifying again.
  const about = await call(api.base, `/v1/accounts/${accountId}`, { method: "PATCH", token: owner.accessToken, body: { about: "We make things." } });
  assert.equal(about.body.verification, "domain");
  const sameDomain = await setWebsite(accountId, owner.accessToken, `${domain}`);
  assert.equal(sameDomain.body.verification, "domain");
  const moved = await setWebsite(accountId, owner.accessToken, `https://${newDomain()}`);
  assert.equal(moved.status, 200);
  assert.equal(moved.body.verification, "unverified");
  assert.equal(moved.body.verifiedAt, null);

  const individual = await call(api.base, "/v1/accounts", { token: owner.accessToken, body: { kind: "individual", name: "Ada" } });
  accountIds.push(individual.body.id);
  const noDomain = await ask(individual.body.id, owner.accessToken, `hr@${domain}`);
  assert.equal(noDomain.status, 409);
  assert.match(noDomain.body.error.message, /individual/);
});

test("your own confirmed address verifies at once; codes run out after 30 minutes, 5 wrong tries, or 5 a day", async () => {
  // A confirmed address at the domain: no code needed.
  const first = newDomain();
  const bossEmail = `boss@${first}`;
  atDomains.push(bossEmail);
  const boss = await signedInAs(api.base, bossEmail);
  const company = await call(api.base, "/v1/accounts", { token: boss.accessToken, body: { kind: "agency", name: "Quick Ltd", website: first } });
  accountIds.push(company.body.id);
  const quick = await ask(company.body.id, boss.accessToken, bossEmail);
  assert.equal(quick.status, 200, JSON.stringify(quick.body));
  domainVerificationResultBody.parse(quick.body);
  assert.equal(quick.body.status, "verified");
  assert.equal(quick.body.account.verification, "domain");
  assert.equal(outbox.sent.filter((e) => e.to === bossEmail).length, 0);

  // Not yet confirmed: a code, like anyone else's address.
  const second = newDomain();
  const newcomerEmail = `newcomer@${second}`;
  atDomains.push(newcomerEmail);
  const newcomer = await signedInAs(api.base, newcomerEmail, { verified: false });
  const other = await call(api.base, "/v1/accounts", { token: newcomer.accessToken, body: { kind: "company", name: "Slow Ltd", website: second } });
  accountIds.push(other.body.id);
  const accountId = other.body.id as string;
  assert.equal((await confirm(accountId, newcomer.accessToken, "123456")).status, 409);
  const sent = await ask(accountId, newcomer.accessToken, newcomerEmail);
  assert.equal(sent.body.status, "code_sent", JSON.stringify(sent.body));
  const row = await latestCode(accountId);
  const code = domainCode(row.id);

  await db.domainVerification.update({ where: { id: row.id }, data: { attempts: MAX_CODE_TRIES } });
  const usedUp = await confirm(accountId, newcomer.accessToken, code);
  assert.equal(usedUp.status, 400);
  assert.match(fieldMessage(usedUp.body, "code"), /wrong 5 times/);

  await db.domainVerification.update({ where: { id: row.id }, data: { attempts: 0, expiresAt: new Date(Date.now() - 1000) } });
  const expired = await confirm(accountId, newcomer.accessToken, code);
  assert.equal(expired.status, 400);
  assert.match(fieldMessage(expired.body, "code"), /expired/);
  assert.deepEqual(await sendDomainCodeEmail(row.id, "job-3"), { sent: false, reason: "the code has expired" });

  // Five codes in a day, the latest over a minute ago.
  const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000);
  await db.domainVerification.update({ where: { id: row.id }, data: { createdAt: hoursAgo(3), expiresAt: hoursAgo(2.5) } });
  await db.domainVerification.createMany({
    data: Array.from({ length: MAX_CODES_PER_DAY - 1 }, () => ({
      accountId,
      email: newcomerEmail,
      domain: second,
      createdAt: hoursAgo(2),
      expiresAt: hoursAgo(1.5),
    })),
  });
  const tooMany = await ask(accountId, newcomer.accessToken, newcomerEmail);
  assert.equal(tooMany.status, 429);
  assert.match(tooMany.body.error.message, /5 codes were sent/);

  // A code is for the domain it was sent to.
  await db.domainVerification.updateMany({ where: { accountId }, data: { createdAt: hoursAgo(30) } });
  assert.equal((await ask(accountId, newcomer.accessToken, newcomerEmail)).body.status, "code_sent");
  const fresh = await latestCode(accountId);
  assert.equal((await setWebsite(accountId, newcomer.accessToken, newDomain())).status, 200);
  const moved = await confirm(accountId, newcomer.accessToken, domainCode(fresh.id));
  assert.equal(moved.status, 409);
  assert.match(moved.body.error.message, /website changed/);
});
