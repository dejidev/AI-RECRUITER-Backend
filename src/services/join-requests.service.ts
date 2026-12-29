import { Prisma, type AccountRole, type HiringAccount, type JoinRequestStatus, type User } from "../generated/prisma/client.js";
import { joinRequestAnsweredMessage, joinRequestMessage } from "../emails/team.js";
import { outranks } from "../lib/account-permissions.js";
import { db } from "../lib/db.js";
import { domainOf } from "../lib/domains.js";
import { emailSender } from "../lib/email.js";
import { fieldError, HttpError } from "../lib/http.js";
import { pageArgs, toPage, type PageQuery } from "../lib/pagination.js";
import { queueEmail, sendJob } from "../lib/queue.js";
import type { AccountAccess } from "../middleware/account.js";
import type { ApproveJoinRequestInput } from "../schemas/join-requests.schema.js";
import type { EmailOutcome } from "./account-emails.service.js";
import { logoUrl } from "./accounts.service.js";

/*
 * Asking to join a company or agency. The owner and admins approve, giving a role below
 * their own, or reject. Someone whose confirmed email is at a verified account's domain is
 * approved at once, as a team member: the domain shows they work there.
 */

export const MAX_PENDING_PER_USER = 10;
export const ASK_AGAIN_DAYS = 7;

const DAY_MS = 24 * 60 * 60 * 1000;

const withPeople = {
  account: { select: { id: true, name: true, kind: true, logoId: true } },
  user: { select: { id: true, name: true, email: true } },
  answeredBy: { select: { name: true } },
} as const;

type JoinRequestRow = Prisma.JoinRequestGetPayload<{ include: typeof withPeople }>;

/** What the owner and admins see. */
export function joinRequestView(row: JoinRequestRow) {
  return {
    id: row.id,
    user: row.user,
    message: row.message,
    status: row.status,
    role: row.role as Exclude<AccountRole, "owner"> | null,
    answeredBy: row.answeredBy,
    answeredAt: row.answeredAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

/** What the person who asked sees: the account, not who answered. */
export function myJoinRequestView(row: JoinRequestRow) {
  return {
    id: row.id,
    account: {
      id: row.account.id,
      name: row.account.name,
      kind: row.account.kind as "company" | "agency",
      logoUrl: logoUrl(row.account),
    },
    message: row.message,
    status: row.status,
    role: row.role as Exclude<AccountRole, "owner"> | null,
    answeredAt: row.answeredAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

/** Whether the user's confirmed email shows they work at the verified account. */
export function joinsAutomatically(account: HiringAccount, user: User): boolean {
  if (account.verification === "unverified" || !account.domain || !user.emailVerifiedAt) return false;
  return domainOf(user.email.slice(user.email.lastIndexOf("@") + 1)) === account.domain;
}

/** Leaves the account's pending invitations to this address: the person has joined. */
const closeInvitations = (accountId: string, email: string, now: Date) =>
  db.invitation.updateMany({ where: { accountId, email, status: "pending" }, data: { status: "cancelled", answeredAt: now } });

/** Asks to join, or joins at once when joinsAutomatically. */
export async function askToJoin(user: User, accountId: string, message: string | null) {
  const account = await db.hiringAccount.findUnique({ where: { id: accountId } });
  // As in lookup: only active companies and agencies can be found, and so joined.
  if (!account || account.kind === "individual" || account.status !== "active") {
    throw new HttpError(404, "Hiring account not found");
  }
  if (user.kind === "staff") throw new HttpError(403, "Staff accounts can't join hiring accounts");
  if (!user.emailVerifiedAt) throw new HttpError(403, "Confirm your email address before asking to join");

  const now = new Date();
  const [member, rejected] = await Promise.all([
    db.membership.findUnique({ where: { accountId_userId: { accountId, userId: user.id } }, select: { id: true } }),
    db.joinRequest.findFirst({
      where: { accountId, userId: user.id, status: "rejected", answeredAt: { gt: new Date(now.getTime() - ASK_AGAIN_DAYS * DAY_MS) } },
      orderBy: { answeredAt: "desc" },
    }),
  ]);
  if (member) throw new HttpError(409, "You're a member of this hiring account already");
  if (rejected) {
    const again = new Date(rejected.answeredAt!.getTime() + ASK_AGAIN_DAYS * DAY_MS);
    throw new HttpError(409, `Your last request was turned down: you can ask again from ${again.toISOString().slice(0, 10)}`);
  }

  let row: JoinRequestRow;
  try {
    if (joinsAutomatically(account, user)) {
      // A request made before the account was verified is replaced by this one.
      const [, created] = await db.$transaction([
        db.joinRequest.updateMany({ where: { accountId, userId: user.id, status: "pending" }, data: { status: "cancelled", answeredAt: now } }),
        db.joinRequest.create({
          data: { accountId, userId: user.id, message, status: "approved", role: "team_member", answeredAt: now },
          include: withPeople,
        }),
        db.membership.create({ data: { accountId, userId: user.id, role: "team_member" } }),
        closeInvitations(accountId, user.email, now),
      ]);
      row = created;
    } else {
      const pending = await db.joinRequest.count({ where: { userId: user.id, status: "pending" } });
      if (pending >= MAX_PENDING_PER_USER) {
        throw new HttpError(409, `You have ${MAX_PENDING_PER_USER} requests waiting for an answer: withdraw one to ask somewhere else`);
      }
      row = await db.joinRequest.create({ data: { accountId, userId: user.id, message }, include: withPeople });
    }
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      throw new HttpError(409, "You asked to join this hiring account already: wait for an answer, or withdraw it");
    }
    throw err;
  }
  await queueEmail(() => sendJob("email.join-request", { joinRequestId: row.id }), "join-request");
  return myJoinRequestView(row);
}

/** The account's join requests, newest first. */
export async function listJoinRequests(access: AccountAccess, query: PageQuery & { status?: JoinRequestStatus | undefined }) {
  const rows = await db.joinRequest.findMany({
    ...pageArgs(query, { accountId: access.account.id, ...(query.status && { status: query.status }) }),
    include: withPeople,
  });
  const page = toPage(rows, query);
  return { data: page.data.map(joinRequestView), nextCursor: page.nextCursor };
}

/** The caller's own join requests, newest first. */
export async function listMyJoinRequests(userId: string, query: PageQuery & { status?: JoinRequestStatus | undefined }) {
  const rows = await db.joinRequest.findMany({
    ...pageArgs(query, { userId, ...(query.status && { status: query.status }) }),
    include: withPeople,
  });
  const page = toPage(rows, query);
  return { data: page.data.map(myJoinRequestView), nextCursor: page.nextCursor };
}

async function pendingRequest(access: AccountAccess, requestId: string) {
  const row = await db.joinRequest.findFirst({ where: { id: requestId, accountId: access.account.id }, include: withPeople });
  if (!row) throw new HttpError(404, "Join request not found");
  if (row.status !== "pending") throw new HttpError(409, `This request was ${row.status} already`);
  return row;
}

/** Answers a pending request, only if it's still pending (P2025 otherwise). */
const answer = (requestId: string, data: Prisma.JoinRequestUncheckedUpdateInput) =>
  db.joinRequest.update({ where: { id: requestId, status: "pending" }, data, include: withPeople });

/** Adds the person with a role below the approver's own, and tells them. */
export async function approveJoinRequest(access: AccountAccess, approver: User, requestId: string, input: ApproveJoinRequestInput) {
  const row = await pendingRequest(access, requestId);
  const role = input.role ?? "team_member";
  if (!outranks(access.role, role)) throw new HttpError(403, "You can give only roles below your own");
  const leadId = input.leadId ?? null;
  if (leadId) {
    if (role !== "team_member") throw fieldError("leadId", "only team members report to a lead");
    const lead = await db.membership.findFirst({ where: { id: leadId, accountId: access.account.id, role: "lead_hiring_manager" } });
    if (!lead) throw fieldError("leadId", "must be a lead hiring manager in this account");
  }

  const now = new Date();
  let updated: JoinRequestRow;
  try {
    [updated] = await db.$transaction([
      answer(row.id, { status: "approved", role, answeredById: approver.id, answeredAt: now }),
      db.membership.create({ data: { accountId: access.account.id, userId: row.userId, role, leadId } }),
      closeInvitations(access.account.id, row.user.email, now),
    ]);
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      throw new HttpError(409, "They're a member of this hiring account already");
    }
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2025") {
      throw new HttpError(409, "This request was answered or withdrawn a moment ago");
    }
    throw err;
  }
  await queueEmail(() => sendJob("email.join-request-answered", { joinRequestId: row.id }), "join-request");
  return joinRequestView(updated);
}

export async function rejectJoinRequest(access: AccountAccess, rejecter: User, requestId: string) {
  const row = await pendingRequest(access, requestId);
  let updated: JoinRequestRow;
  try {
    updated = await answer(row.id, { status: "rejected", answeredById: rejecter.id, answeredAt: new Date() });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2025") {
      throw new HttpError(409, "This request was answered or withdrawn a moment ago");
    }
    throw err;
  }
  await queueEmail(() => sendJob("email.join-request-answered", { joinRequestId: row.id }), "join-request");
  return joinRequestView(updated);
}

/** The person who asked takes it back. Their own requests only: anyone else's is a 404. */
export async function withdrawJoinRequest(userId: string, requestId: string) {
  const row = await db.joinRequest.findFirst({ where: { id: requestId, userId } });
  if (!row) throw new HttpError(404, "Join request not found");
  const { count } = await db.joinRequest.updateMany({
    where: { id: row.id, status: "pending" },
    data: { status: "cancelled", answeredAt: new Date() },
  });
  if (count === 0) throw new HttpError(409, `This request was ${row.status === "pending" ? "answered a moment ago" : `${row.status} already`}`);
}

/**
 * Tells the owner and admins about a request, or that someone joined automatically. One
 * email each, keyed by member, so a retried job doesn't send twice.
 */
export async function sendJoinRequestEmail(joinRequestId: string, jobId: string): Promise<EmailOutcome> {
  const row = await db.joinRequest.findUnique({ where: { id: joinRequestId }, include: withPeople });
  if (!row) return { sent: false, reason: "the request was deleted" };
  const automatic = row.status === "approved" && row.answeredById === null;
  if (row.status !== "pending" && !automatic) return { sent: false, reason: `the request was ${row.status}` };

  const account = await db.hiringAccount.findUniqueOrThrow({ where: { id: row.accountId }, select: { domain: true } });
  const reviewers = await db.membership.findMany({
    where: { accountId: row.accountId, role: { in: ["owner", "admin"] } },
    select: { id: true, user: { select: { email: true } } },
    orderBy: { createdAt: "asc" },
  });
  const message = joinRequestMessage({
    accountId: row.accountId,
    accountName: row.account.name,
    name: row.user.name,
    email: row.user.email,
    note: row.message,
    joinedAs: automatic ? { domain: account.domain ?? "" } : null,
  });
  const ids: string[] = [];
  for (const reviewer of reviewers) {
    const { id } = await emailSender.send({ to: reviewer.user.email, ...message }, { idempotencyKey: `join-request/${jobId}/${reviewer.id}` });
    ids.push(id);
  }
  return ids.length ? { sent: true, emailId: ids.join(",") } : { sent: false, reason: "the account has no owner or admins" };
}

/** Tells the person who asked how their request was answered. */
export async function sendJoinRequestAnsweredEmail(joinRequestId: string, jobId: string): Promise<EmailOutcome> {
  const row = await db.joinRequest.findUnique({ where: { id: joinRequestId }, include: withPeople });
  if (!row) return { sent: false, reason: "the request was deleted" };
  if (row.status !== "approved" && row.status !== "rejected") return { sent: false, reason: `the request is ${row.status}` };
  const message = joinRequestAnsweredMessage({
    accountName: row.account.name,
    approvedAs: row.status === "approved" ? (row.role as AccountRole) : null,
  });
  const { id } = await emailSender.send({ to: row.user.email, ...message }, { idempotencyKey: `join-request-answered/${jobId}` });
  return { sent: true, emailId: id };
}
