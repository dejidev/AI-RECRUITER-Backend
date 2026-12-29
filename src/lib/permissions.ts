/**
 * Staff permissions. Each /v1/admin route names the one it needs (requireStaff in
 * middleware/staff.ts), and a staff role is a list of them. Super admins have them all.
 * Add names here as admin tools are built. Removing one takes it from every role at once,
 * because roles that still list it are ignored for that name.
 */
export const PERMISSIONS = {
  "users.read": "Search and view users",
  "users.manage": "Suspend, ban and reactivate users, end their sessions, and reset their two-step verification",
  "users.support": "Email users a password reset link",
  "accounts.read": "Search and view hiring accounts",
  "accounts.verify": "Verify hiring accounts and review verification requests",
  "accounts.manage": "Block, suspend and reactivate hiring accounts, and change their owner",
  "accounts.merge": "Merge duplicate hiring accounts",
  "billing.read": "See subscriptions, payments and AI spend",
  "billing.manage": "Add or remove credits",
  "billing.refund": "Refund payments",
  "jobs.moderate": "Approve, reject and take down jobs",
  "reports.handle": "Handle reports from users",
  "content.manage": "Manage the categories, skills and locations used in forms",
} as const satisfies Record<string, string>;

export type Permission = keyof typeof PERMISSIONS;

export const ALL_PERMISSIONS = Object.keys(PERMISSIONS) as Permission[];

export const isPermission = (name: string): name is Permission => Object.hasOwn(PERMISSIONS, name);
