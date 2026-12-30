import { Prisma, type AccountRole, type Membership, type User } from "../generated/prisma/client.js";
import { ownershipTransferredMessage } from "../emails/team.js";
import { outranks, ROLES_BY_RANK } from "../lib/account-permissions.js";
import { db } from "../lib/db.js";
import { emailSender } from "../lib/email.js";
import { fieldError, HttpError } from "../lib/http.js";
import { pageArgs, toPage, type PageQuery } from "../lib/pagination.js";
import { verifyPassword } from "../lib/password.js";
import { queueEmail, sendJob } from "../lib/queue.js";
import type { AccountAccess } from "../middleware/account.js";
import type { TransferOwnershipInput, UpdateMemberInput } from "../schemas/team.schema.js";
import { passJobs } from "./jobs.service.js";
import type { EmailOutcome } from "./account-emails.service.js";
import { MAX_OWNED_ACCOUNTS } from "./accounts.service.js";

/*
 * The members of a hiring account. Who may do what is in lib/account-permissions.ts; the
 * routes check the caller's permission, and these functions the rules that depend on the
 * other member.
 */

type MemberRow = Membership & { user: { name: string; email: string } };

const withUser = { user: { select: { name: true, email: true } } } as const;

export function memberView(member: MemberRow) {
  return {
    id: member.id,
    userId: member.userId,
    name: member.user.name,
    email: member.user.email,
    role: member.role,
    leadId: member.leadId,
    joinedAt: member.createdAt.toISOString(),
  };
}

/** The account's members, newest first, a page at a time. */
export async function listMembers(accountId: string, query: PageQuery) {
  const rows = await db.membership.findMany({ ...pageArgs(query, { accountId }), include: withUser });
  const page = toPage(rows, query);
  return { data: page.data.map(memberView), nextCursor: page.nextCursor };
}

/**
 * Another member the caller may manage: one ranked below them, and for a lead, one of
 * their own team members. Members manage themselves only by leaving.
 */
async function manageableMember(access: AccountAccess, memberId: string) {
  const target = await db.membership.findFirst({ where: { id: memberId, accountId: access.account.id }, include: withUser });
  if (!target) throw new HttpError(404, "Member not found");
  if (target.id === access.membershipId) throw new HttpError(403, "You can't change or remove yourself: to leave, use leave");
  if (!outranks(access.role, target.role)) throw new HttpError(403, "You can manage only members ranked below you");
  if (access.role === "lead_hiring_manager" && target.leadId !== access.membershipId) {
    throw new HttpError(403, "Lead hiring managers manage only their own team members");
  }
  return target;
}

/** Pending invitations a member with this role may no longer send: those for roles not below it. */
export function cancelInvitationsBeyond(membershipId: string, role: AccountRole) {
  return db.invitation.updateMany({
    where: { invitedById: membershipId, status: "pending", role: { in: ROLES_BY_RANK.filter((r) => !outranks(role, r)) } },
    data: { status: "cancelled", answeredAt: new Date() },
  });
}

/**
 * Changes a member's role (to one below the caller's) or the lead a team member reports to.
 * Pending invitations they could no longer send are cancelled. Team members don't lead jobs,
 * so a lead who becomes one passes their jobs to the caller.
 */
export async function updateMember(access: AccountAccess, memberId: string, input: UpdateMemberInput) {
  const target = await manageableMember(access, memberId);
  const role = input.role ?? target.role;
  if (input.role && !outranks(access.role, input.role)) throw new HttpError(403, "You can give only roles below your own");
  if (input.leadId && role !== "team_member") throw fieldError("leadId", "only team members report to a lead");

  // Only team members have a lead; one who stays a team member keeps theirs unless leadId is sent.
  const leadId = role === "team_member" ? (input.leadId === undefined ? target.leadId : input.leadId) : null;
  if (leadId && leadId !== target.leadId) {
    const lead = await db.membership.findFirst({
      where: { id: leadId, accountId: access.account.id, role: "lead_hiring_manager" },
      select: { id: true },
    });
    if (!lead) throw fieldError("leadId", "must be a lead hiring manager in this account");
  }
  const [, updated] = await db.$transaction([
    passJobs(target.id, role === "team_member" ? access.membershipId : target.id),
    db.membership.update({ where: { id: target.id }, data: { role, leadId }, include: withUser }),
    cancelInvitationsBeyond(target.id, role),
  ]);
  return memberView(updated);
}

/**
 * Removes a member: they lose access at once, as every request reads the membership. Their
 * invitations go with them, and their team members stay, without a lead (the database
 * does both). The jobs they lead pass to whoever removed them.
 */
export async function removeMember(access: AccountAccess, memberId: string) {
  const target = await manageableMember(access, memberId);
  await db.$transaction([passJobs(target.id, access.membershipId), db.membership.delete({ where: { id: target.id } })]);
}

/**
 * Leaves the account. The owner transfers ownership first: an account always has one. The
 * jobs the member leads pass to the owner.
 */
export async function leaveAccount(access: AccountAccess) {
  if (access.role === "owner") {
    throw new HttpError(409, "Transfer ownership to another member before leaving: a hiring account always has an owner");
  }
  const owner = await db.membership.findFirstOrThrow({ where: { accountId: access.account.id, role: "owner" }, select: { id: true } });
  await db.$transaction([passJobs(access.membershipId, owner.id), db.membership.delete({ where: { id: access.membershipId } })]);
}

/**
 * Makes another member the owner; the owner becomes an admin, and their pending invitations
 * for admins are cancelled. Needs the owner's password, so a stolen session can't give the
 * account away. Both are emailed.
 */
export async function transferOwnership(access: AccountAccess, owner: User, input: TransferOwnershipInput) {
  if (!(await verifyPassword(input.password, owner.passwordHash))) throw fieldError("password", "is wrong");
  const target = await db.membership.findFirst({ where: { id: input.memberId, accountId: access.account.id } });
  if (!target) throw new HttpError(404, "Member not found");
  if (target.id === access.membershipId) throw new HttpError(409, "You're the owner already");
  const owned = await db.membership.count({ where: { userId: target.userId, role: "owner" } });
  if (owned >= MAX_OWNED_ACCOUNTS) {
    throw new HttpError(409, `They own ${MAX_OWNED_ACCOUNTS} hiring accounts already, the most anyone can`);
  }

  let updated: MemberRow;
  try {
    // The owner steps down first: the database allows one owner per account.
    [, updated] = await db.$transaction([
      db.membership.update({ where: { id: access.membershipId, role: "owner" }, data: { role: "admin" } }),
      db.membership.update({ where: { id: target.id }, data: { role: "owner", leadId: null }, include: withUser }),
      cancelInvitationsBeyond(access.membershipId, "admin"),
    ]);
  } catch (err) {
    // The owner or the member changed in the meantime (another transfer, a removal).
    if (err instanceof Prisma.PrismaClientKnownRequestError && (err.code === "P2025" || err.code === "P2002")) {
      throw new HttpError(409, "The account's members changed while ownership was being transferred: try again");
    }
    throw err;
  }

  const job = { accountId: access.account.id, previousOwnerId: owner.id, newOwnerId: target.userId };
  await queueEmail(() => sendJob("email.ownership-transferred", { ...job, to: "new" }), "transfer-ownership");
  await queueEmail(() => sendJob("email.ownership-transferred", { ...job, to: "previous" }), "transfer-ownership");
  return memberView(updated);
}

export async function sendOwnershipTransferredEmail(
  data: { accountId: string; previousOwnerId: string; newOwnerId: string; to: "previous" | "new" },
  jobId: string,
): Promise<EmailOutcome> {
  const [account, users] = await Promise.all([
    db.hiringAccount.findUnique({ where: { id: data.accountId }, select: { name: true } }),
    db.user.findMany({ where: { id: { in: [data.previousOwnerId, data.newOwnerId] } }, select: { id: true, name: true, email: true } }),
  ]);
  const previous = users.find((u) => u.id === data.previousOwnerId);
  const next = users.find((u) => u.id === data.newOwnerId);
  if (!account) return { sent: false, reason: "the hiring account was deleted" };
  const recipient = data.to === "new" ? next : previous;
  if (!recipient) return { sent: false, reason: "the account was deleted" };
  const message = ownershipTransferredMessage({
    accountName: account.name,
    previousOwnerName: previous?.name ?? "The previous owner",
    newOwnerName: next?.name ?? "another member",
    to: data.to,
  });
  const { id } = await emailSender.send({ to: recipient.email, ...message }, { idempotencyKey: `ownership-transferred/${jobId}` });
  return { sent: true, emailId: id };
}
