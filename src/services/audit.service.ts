import type { Prisma } from "../generated/prisma/client.js";
import { db } from "../lib/db.js";

/**
 * Every action the audit log records, named "<area>.<action>" like permissions. Add one
 * with each new staff tool.
 */
export const AUDIT_ACTIONS = {
  "users.reset-two-step": "Turned off a user's two-step verification",
} as const;

export type AuditAction = keyof typeof AUDIT_ACTIONS;

export interface AuditEntry {
  /** The staff user who acted, or null for a script. */
  actorId: string | null;
  action: AuditAction;
  target?: { type: "user"; id: string };
  /** Why, in the staff member's words. */
  reason?: string;
  details?: Prisma.InputJsonObject;
  ipAddress?: string | null;
}

/**
 * The write that records an action. Run it in the same transaction as the change, so
 * neither happens without the other:
 *
 *   await db.$transaction([db.user.update(...), audit({ actorId, action, ... })]);
 */
export function audit(entry: AuditEntry) {
  return db.auditLog.create({
    data: {
      actorId: entry.actorId,
      action: entry.action,
      targetType: entry.target?.type ?? null,
      targetId: entry.target?.id ?? null,
      reason: entry.reason ?? null,
      ipAddress: entry.ipAddress ?? null,
      ...(entry.details && { details: entry.details }),
    },
  });
}
