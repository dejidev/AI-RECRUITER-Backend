import type { AccountRole } from "../generated/prisma/client.js";

/*
 * What each role in a hiring account may do. Routes ask for a permission
 * (middleware/account.ts, requireAccountPermission), never a role, so changing what a role
 * can do is a change here. Services add the checks that depend on the other member, such as
 * a lead managing only their own team members (outranks, below).
 */

export const ACCOUNT_PERMISSIONS = [
  "account.read",
  "account.edit",
  "members.read",
  "members.manage",
  "invitations.send",
  "clients.manage",
  /** Create jobs, and run the ones you lead. */
  "jobs.create",
  /** See and edit every job in the account, and choose who leads each. */
  "jobs.manage-all",
  "join-requests.review",
  "pipeline.manage",
  "ownership.transfer",
] as const;

export type AccountPermission = (typeof ACCOUNT_PERMISSIONS)[number];

const TEAM_MEMBER: readonly AccountPermission[] = ["account.read", "members.read"];
const LEAD: readonly AccountPermission[] = [...TEAM_MEMBER, "members.manage", "invitations.send", "clients.manage", "jobs.create"];
const ADMIN: readonly AccountPermission[] = [...LEAD, "account.edit", "jobs.manage-all", "join-requests.review", "pipeline.manage"];
const OWNER: readonly AccountPermission[] = [...ADMIN, "ownership.transfer"];

export const ROLE_PERMISSIONS: Record<AccountRole, readonly AccountPermission[]> = {
  owner: OWNER,
  admin: ADMIN,
  lead_hiring_manager: LEAD,
  team_member: TEAM_MEMBER,
};

/** Highest first. */
export const ROLES_BY_RANK: readonly AccountRole[] = ["owner", "admin", "lead_hiring_manager", "team_member"];

export function can(role: AccountRole, permission: AccountPermission): boolean {
  return ROLE_PERMISSIONS[role].includes(permission);
}

/**
 * Whether a member with role `a` ranks above one with role `b`. Members manage only those
 * ranked below them, and give only roles below their own.
 */
export function outranks(a: AccountRole, b: AccountRole): boolean {
  return ROLES_BY_RANK.indexOf(a) < ROLES_BY_RANK.indexOf(b);
}

const ROLE_NAMES: Record<AccountRole, string> = {
  owner: "the owner",
  admin: "an admin",
  lead_hiring_manager: "a lead hiring manager",
  team_member: "a team member",
};

/** "the owner, an admin or a lead hiring manager": who has the permission, for messages. */
export function whoCan(permission: AccountPermission): string {
  const names = ROLES_BY_RANK.filter((role) => can(role, permission)).map((role) => ROLE_NAMES[role]);
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} or ${names.at(-1)}` : (names[0] ?? "nobody");
}
