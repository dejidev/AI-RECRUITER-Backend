import { Prisma, type AccountRole, type InvitationStatus, type User } from "../generated/prisma/client.js";
import { invitationMessage } from "../emails/team.js";
import { outranks } from "../lib/account-permissions.js";
import { db } from "../lib/db.js";
import { emailSender } from "../lib/email.js";
import { fieldError, HttpError } from "../lib/http.js";
import { pageArgs, toPage, type PageQuery } from "../lib/pagination.js";
import { queueEmail, sendJob } from "../lib/queue.js";
import { invitationIdOf, invitationToken } from "../lib/tokens.js";
import type { AccountAccess } from "../middleware/account.js";
import type { SendInvitationInput } from "../schemas/team.schema.js";
import type { EmailOutcome } from "./account-emails.service.js";
import { accountView, logoUrl } from "./accounts.service.js";

/*
 * Invitations to join a hiring account. Members invite people only to roles below their own,
 * and a lead only team members, to their own team. The link's token is computed from the
 * invitation's id (lib/tokens.ts), so every email for one invitation carries the same link.
 */

export const INVITATION_DAYS = 7;
/** Against using invitations to send spam. */
export const MAX_PENDING_INVITATIONS = 50;
export const MAX_INVITATIONS_PER_DAY = 100;
export const MAX_SENDS = 4;
export const RESEND_WAIT_MINUTES = 10;

const DAY_MS = 24 * 60 * 60 * 1000;
const expiryFrom = (from: Date) => new Date(from.getTime() + INVITATION_DAYS * DAY_MS);

const withInviter = { invitedBy: { select: { id: true, user: { select: { name: true } } } } } as const;

type InvitationRow = Prisma.InvitationGetPayload<{ include: typeof withInviter }>;

export function invitationView(row: InvitationRow) {
  return {
    id: row.id,
    email: row.email,
    role: row.role as Exclude<AccountRole, "owner">,
    leadId: row.leadId,
    invitedBy: { memberId: row.invitedBy.id, name: row.invitedBy.user.name },
    status: row.status,
    sendCount: row.sendCount,
    lastSentAt: row.lastSentAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
    answeredAt: row.answeredAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

/** Invites an address to the account, and queues the email. */
export async function sendInvitation(access: AccountAccess, inviter: User, input: SendInvitationInput) {
  const { account } = access;
  if (account.kind === "individual") {
    throw new HttpError(409, "An individual's hiring account is for them alone, so it can't have other members");
  }
  if (!inviter.emailVerifiedAt) throw new HttpError(403, "Confirm your email address before inviting people");
  if (!outranks(access.role, input.role)) {
    throw new HttpError(
      403,
      access.role === "lead_hiring_manager"
        ? "Lead hiring managers can invite only team members"
        : "You can invite people only to roles below your own",
    );
  }

  let leadId = input.leadId ?? null;
  if (leadId && input.role !== "team_member") throw fieldError("leadId", "only team members report to a lead");
  if (access.role === "lead_hiring_manager") {
    // A lead's team members join the lead's own team.
    if (leadId && leadId !== access.membershipId) {
      throw new HttpError(403, "Lead hiring managers invite team members to their own team");
    }
    leadId = access.membershipId;
  } else if (leadId) {
    const lead = await db.membership.findFirst({ where: { id: leadId, accountId: account.id, role: "lead_hiring_manager" } });
    if (!lead) throw fieldError("leadId", "must be a lead hiring manager in this account");
  }

  const member = await db.membership.findFirst({ where: { accountId: account.id, user: { email: input.email } }, select: { id: true } });
  if (member) throw new HttpError(409, "Someone with this email address is already a member");

  const now = new Date();
  const [pending, today] = await Promise.all([
    db.invitation.count({ where: { accountId: account.id, status: "pending" } }),
    db.invitation.count({ where: { accountId: account.id, createdAt: { gt: new Date(now.getTime() - DAY_MS) } } }),
  ]);
  if (pending >= MAX_PENDING_INVITATIONS) {
    throw new HttpError(409, `This account has ${MAX_PENDING_INVITATIONS} pending invitations: cancel some before sending more`);
  }
  if (today >= MAX_INVITATIONS_PER_DAY) {
    throw new HttpError(429, `This account sent ${MAX_INVITATIONS_PER_DAY} invitations in the last day: try again tomorrow`, {
      code: "RATE_LIMITED",
    });
  }

  let row: InvitationRow;
  try {
    row = await db.invitation.create({
      data: {
        accountId: account.id,
        email: input.email,
        role: input.role,
        leadId,
        invitedById: access.membershipId,
        lastSentAt: now,
        expiresAt: expiryFrom(now),
      },
      include: withInviter,
    });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      throw new HttpError(409, "This address has a pending invitation already: resend that one instead");
    }
    throw err;
  }
  await queueEmail(() => sendJob("email.invitation", { invitationId: row.id }), "invitation");
  return invitationView(row);
}

/** The account's invitations, newest first. Leads see only the ones they sent. */
export async function listInvitations(access: AccountAccess, query: PageQuery & { status?: InvitationStatus | undefined }) {
  const rows = await db.invitation.findMany({
    ...pageArgs(query, {
      accountId: access.account.id,
      ...(query.status && { status: query.status }),
      ...(access.role === "lead_hiring_manager" && { invitedById: access.membershipId }),
    }),
    include: withInviter,
  });
  const page = toPage(rows, query);
  return { data: page.data.map(invitationView), nextCursor: page.nextCursor };
}

/**
 * A pending invitation the caller may manage: one for a role below theirs, and for a lead,
 * one they sent. Leads can't see others' invitations, so those are a 404 for them.
 */
async function manageableInvitation(access: AccountAccess, invitationId: string) {
  const row = await db.invitation.findFirst({ where: { id: invitationId, accountId: access.account.id }, include: withInviter });
  if (!row || (access.role === "lead_hiring_manager" && row.invitedById !== access.membershipId)) {
    throw new HttpError(404, "Invitation not found");
  }
  if (!outranks(access.role, row.role)) throw new HttpError(403, "You can manage only invitations to roles below your own");
  if (row.status !== "pending") throw new HttpError(409, `This invitation was ${row.status} already`);
  return row;
}

export async function cancelInvitation(access: AccountAccess, invitationId: string) {
  const row = await manageableInvitation(access, invitationId);
  const { count } = await db.invitation.updateMany({
    where: { id: row.id, status: "pending" },
    data: { status: "cancelled", answeredAt: new Date() },
  });
  if (count === 0) throw new HttpError(409, "This invitation was answered or cancelled already");
}

/** Emails the invitation again, with the same link, and gives it another 7 days. */
export async function resendInvitation(access: AccountAccess, invitationId: string) {
  const row = await manageableInvitation(access, invitationId);
  if (row.sendCount >= MAX_SENDS) {
    throw new HttpError(409, `This invitation was sent ${MAX_SENDS} times already: cancel it and invite again if you need to`);
  }
  const now = new Date();
  const waitMs = row.lastSentAt.getTime() + RESEND_WAIT_MINUTES * 60_000 - now.getTime();
  if (waitMs > 0) {
    throw new HttpError(429, `This invitation was sent less than ${RESEND_WAIT_MINUTES} minutes ago`, {
      code: "RATE_LIMITED",
      retryAfterSeconds: Math.ceil(waitMs / 1000),
    });
  }
  // Only if nothing changed it since it was read, so two resends at once send one email.
  const { count } = await db.invitation.updateMany({
    where: { id: row.id, status: "pending", sendCount: row.sendCount },
    data: { sendCount: { increment: 1 }, lastSentAt: now, expiresAt: expiryFrom(now) },
  });
  if (count === 0) throw new HttpError(409, "This invitation changed while it was being resent: try again");
  await queueEmail(() => sendJob("email.invitation", { invitationId: row.id }), "invitation");
  return invitationView(await db.invitation.findUniqueOrThrow({ where: { id: row.id }, include: withInviter }));
}

/** Emails an invitation, unless it was answered, cancelled or has expired since it was queued. */
export async function sendInvitationEmail(invitationId: string, jobId: string): Promise<EmailOutcome> {
  const row = await db.invitation.findUnique({
    where: { id: invitationId },
    include: { account: { select: { name: true } }, ...withInviter },
  });
  if (!row) return { sent: false, reason: "the invitation was deleted" };
  if (row.status !== "pending") return { sent: false, reason: `the invitation was ${row.status}` };
  if (row.expiresAt <= new Date()) return { sent: false, reason: "the invitation has expired" };
  const message = invitationMessage({
    accountName: row.account.name,
    inviterName: row.invitedBy.user.name,
    role: row.role,
    token: invitationToken(row.id),
    expiresAt: row.expiresAt,
  });
  const { id } = await emailSender.send({ to: row.email, ...message }, { idempotencyKey: `invitation/${jobId}` });
  return { sent: true, emailId: id };
}

/*
 * Answering an invitation, from its link.
 */

const CLOSED: Record<Exclude<InvitationStatus, "pending">, string> = {
  accepted: "This invitation was accepted already",
  declined: "This invitation was declined",
  cancelled: "This invitation was cancelled",
};

/** The pending, unexpired invitation a link is for: 404 for a link this server didn't make, 410 for one that ended. */
async function openInvitation(token: string) {
  const invitationId = invitationIdOf(token);
  const row = invitationId
    ? await db.invitation.findUnique({ where: { id: invitationId }, include: { account: true, ...withInviter } })
    : null;
  if (!row) throw new HttpError(404, "Invitation not found");
  if (row.status !== "pending") throw new HttpError(410, CLOSED[row.status]);
  if (row.expiresAt <= new Date()) throw new HttpError(410, "This invitation has expired: ask whoever sent it for a new one");
  return row;
}

/** What the invitation page shows: who invited whom, to which account, as what. Public: the link is the key. */
export async function peekInvitation(token: string) {
  const row = await openInvitation(token);
  return {
    account: { id: row.account.id, name: row.account.name, kind: row.account.kind, logoUrl: logoUrl(row.account) },
    invitedBy: { name: row.invitedBy.user.name },
    role: row.role as Exclude<AccountRole, "owner">,
    email: row.email,
    expiresAt: row.expiresAt.toISOString(),
  };
}

/** The invitation, for the signed-in user it was sent to. */
async function invitationFor(user: User, token: string) {
  const row = await openInvitation(token);
  if (user.email !== row.email) {
    throw new HttpError(403, "This invitation is for another email address: sign in with that address to answer it");
  }
  return row;
}

/**
 * Joins the account with the invitation's role (and lead). The link was emailed to the
 * address, so accepting also confirms it.
 */
export async function acceptInvitation(user: User, token: string) {
  const row = await invitationFor(user, token);
  if (user.kind === "staff") throw new HttpError(403, "Staff accounts can't join hiring accounts");
  const now = new Date();
  try {
    await db.$transaction([
      // Only while still pending: two accepts at once, or a cancel in between, fail here (P2025).
      db.invitation.update({ where: { id: row.id, status: "pending" }, data: { status: "accepted", answeredAt: now } }),
      db.membership.create({ data: { accountId: row.accountId, userId: user.id, role: row.role, leadId: row.leadId } }),
      // They're in now, so a request to join is answered.
      db.joinRequest.updateMany({
        where: { accountId: row.accountId, userId: user.id, status: "pending" },
        data: { status: "cancelled", answeredAt: now },
      }),
      ...(user.emailVerifiedAt ? [] : [db.user.update({ where: { id: user.id }, data: { emailVerifiedAt: now } })]),
    ]);
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      throw new HttpError(409, "You're a member of this hiring account already");
    }
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2025") {
      throw new HttpError(410, "This invitation was answered or cancelled a moment ago");
    }
    throw err;
  }
  return accountView(row.account, row.role);
}

export async function declineInvitation(user: User, token: string) {
  const row = await invitationFor(user, token);
  const { count } = await db.invitation.updateMany({
    where: { id: row.id, status: "pending" },
    data: { status: "declined", answeredAt: new Date() },
  });
  if (count === 0) throw new HttpError(410, "This invitation was answered or cancelled a moment ago");
}
