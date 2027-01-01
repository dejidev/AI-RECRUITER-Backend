/**
 * Every action the audit log records (services/audit.service.ts), named "<area>.<action>"
 * like permissions. Add one with each new staff tool.
 */
export const AUDIT_ACTIONS = {
  "staff.create-super-admin": "Created a super admin account, with the script",
  "users.reset-two-step": "Turned off a user's two-step verification",
  "jobs.approve": "Approved a job waiting for review, which went live",
  "jobs.reject": "Sent a job waiting for review back to draft, with a note for the poster",
} as const;

export type AuditAction = keyof typeof AUDIT_ACTIONS;

export const AUDIT_ACTION_NAMES = Object.keys(AUDIT_ACTIONS) as AuditAction[];
