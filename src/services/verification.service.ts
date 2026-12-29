import type { User } from "../generated/prisma/client.js";
import { domainCodeMessage } from "../emails/team.js";
import { db } from "../lib/db.js";
import { domainOf } from "../lib/domains.js";
import { emailSender } from "../lib/email.js";
import { fieldError, HttpError } from "../lib/http.js";
import { queueEmail, sendJob } from "../lib/queue.js";
import { domainCode, domainCodeMatches } from "../lib/tokens.js";
import type { AccountAccess } from "../middleware/account.js";
import type { EmailOutcome } from "./account-emails.service.js";
import { accountView } from "./accounts.service.js";

/*
 * Domain verification: proving a company or agency controls its website's domain, by a
 * code emailed to an address at exactly that domain. The code is computed from the
 * verification's id (lib/tokens.ts).
 */

export const CODE_MINUTES = 30;
export const MAX_CODE_TRIES = 5;
export const MAX_CODES_PER_DAY = 5;
export const CODE_WAIT_SECONDS = 60;

const DAY_MS = 24 * 60 * 60 * 1000;

/** The domain to verify, or why there's none. */
function domainToVerify(access: AccountAccess): string {
  const { account } = access;
  if (account.kind === "individual") throw new HttpError(409, "An individual's hiring account has no domain to verify");
  if (account.verification === "admin") throw new HttpError(409, "Our staff verified this account already");
  if (account.verification === "domain") throw new HttpError(409, "This account is verified by its domain already");
  if (!account.domain) {
    throw new HttpError(409, "Add the company's website first: one on its own domain, not a social or shared site");
  }
  return account.domain;
}

/**
 * Sends a code to an address at the account's domain. If the address is the caller's own,
 * already confirmed, they've proven the mailbox: the account is verified at once.
 */
export async function requestDomainVerification(access: AccountAccess, caller: User, email: string) {
  const domain = domainToVerify(access);
  if (domainOf(email.slice(email.lastIndexOf("@") + 1)) !== domain) throw fieldError("email", `must be an address at ${domain}`);
  const now = new Date();

  if (email === caller.email && caller.emailVerifiedAt) {
    const [account] = await db.$transaction([
      db.hiringAccount.update({ where: { id: access.account.id }, data: { verification: "domain", verifiedAt: now } }),
      db.domainVerification.create({
        data: { accountId: access.account.id, email, domain, requestedById: caller.id, expiresAt: now, confirmedAt: now },
      }),
    ]);
    return { status: "verified" as const, account: accountView(account, access.role) };
  }

  const recent = await db.domainVerification.findMany({
    where: { accountId: access.account.id, createdAt: { gt: new Date(now.getTime() - DAY_MS) } },
    orderBy: { createdAt: "desc" },
    select: { createdAt: true },
  });
  const waitMs = recent[0] ? recent[0].createdAt.getTime() + CODE_WAIT_SECONDS * 1000 - now.getTime() : 0;
  if (waitMs > 0) {
    throw new HttpError(429, "A code was sent less than a minute ago", { code: "RATE_LIMITED", retryAfterSeconds: Math.ceil(waitMs / 1000) });
  }
  if (recent.length >= MAX_CODES_PER_DAY) {
    throw new HttpError(429, `${MAX_CODES_PER_DAY} codes were sent for this account in the last day: try again tomorrow`, {
      code: "RATE_LIMITED",
    });
  }

  const verification = await db.domainVerification.create({
    data: {
      accountId: access.account.id,
      email,
      domain,
      requestedById: caller.id,
      expiresAt: new Date(now.getTime() + CODE_MINUTES * 60_000),
    },
  });
  await queueEmail(() => sendJob("email.domain-code", { verificationId: verification.id }), "domain-verification");
  return { status: "code_sent" as const, email, expiresAt: verification.expiresAt.toISOString() };
}

/** Checks the latest code; the right one verifies the account. */
export async function confirmDomainVerification(access: AccountAccess, code: string) {
  domainToVerify(access);
  const latest = await db.domainVerification.findFirst({
    where: { accountId: access.account.id, confirmedAt: null },
    orderBy: { createdAt: "desc" },
  });
  if (!latest) throw new HttpError(409, "Ask for a code first");
  if (latest.domain !== access.account.domain) {
    throw new HttpError(409, "The website changed since the code was sent: ask for a new one");
  }
  if (latest.expiresAt <= new Date()) throw fieldError("code", "has expired: ask for a new one");
  if (latest.attempts >= MAX_CODE_TRIES) throw fieldError("code", `was wrong ${MAX_CODE_TRIES} times: ask for a new one`);

  if (!domainCodeMatches(latest.id, code)) {
    await db.domainVerification.updateMany({
      where: { id: latest.id, attempts: { lt: MAX_CODE_TRIES } },
      data: { attempts: { increment: 1 } },
    });
    throw fieldError("code", "is wrong");
  }

  const now = new Date();
  const [account] = await db.$transaction([
    db.hiringAccount.update({ where: { id: access.account.id }, data: { verification: "domain", verifiedAt: now } }),
    db.domainVerification.update({ where: { id: latest.id }, data: { confirmedAt: now } }),
  ]);
  return accountView(account, access.role);
}

/** Emails a code, unless it was used, or has expired, since it was queued. */
export async function sendDomainCodeEmail(verificationId: string, jobId: string): Promise<EmailOutcome> {
  const row = await db.domainVerification.findUnique({
    where: { id: verificationId },
    include: { account: { select: { name: true } }, requestedBy: { select: { name: true } } },
  });
  if (!row) return { sent: false, reason: "the verification was deleted" };
  if (row.confirmedAt) return { sent: false, reason: "the account was verified already" };
  if (row.expiresAt <= new Date()) return { sent: false, reason: "the code has expired" };
  const message = domainCodeMessage({
    accountName: row.account.name,
    requesterName: row.requestedBy?.name ?? "A member",
    domain: row.domain,
    code: domainCode(row.id),
  });
  const { id } = await emailSender.send({ to: row.email, ...message }, { idempotencyKey: `domain-code/${jobId}` });
  return { sent: true, emailId: id };
}
