import type { Membership } from "../generated/prisma/client.js";
import { db } from "../lib/db.js";
import { pageArgs, toPage, type PageQuery } from "../lib/pagination.js";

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

