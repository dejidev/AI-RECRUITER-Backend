import type { Prisma } from "../generated/prisma/client.js";
import { db } from "../lib/db.js";
import type { AuditAction } from "../lib/audit-actions.js";
import { type PageQuery, pageArgs, toPage } from "../lib/pagination.js";

export interface AuditEntry {
  /** The staff user who acted, or null for a script. */
  actorId: string | null;
  action: AuditAction;
  target?: { type: "user" | "job"; id: string };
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
  return db.auditLog.create({ data: auditData(entry) });
}

/** The row for an entry, for writing it inside an interactive transaction (tx.auditLog.create). */
export function auditData(entry: AuditEntry) {
  return {
    actorId: entry.actorId,
    action: entry.action,
    targetType: entry.target?.type ?? null,
    targetId: entry.target?.id ?? null,
    reason: entry.reason ?? null,
    ipAddress: entry.ipAddress ?? null,
    ...(entry.details && { details: entry.details }),
  };
}

/**
 * One page of the audit log, newest first, optionally only one actor's, one action or one
 * record's. Each entry names its actor as their account is now, or null if it's gone.
 */
export async function listAuditLog(query: PageQuery & { actorId?: string | undefined; action?: AuditAction | undefined; targetId?: string | undefined }) {
  const rows = await db.auditLog.findMany(
    pageArgs(query, {
      ...(query.actorId && { actorId: query.actorId }),
      ...(query.action && { action: query.action }),
      ...(query.targetId && { targetId: query.targetId }),
    }),
  );
  const page = toPage(rows, query);
  const actorIds = [...new Set(page.data.flatMap((row) => (row.actorId ? [row.actorId] : [])))];
  const actors = new Map(
    (await db.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, name: true, email: true } })).map((u) => [u.id, u]),
  );
  return {
    data: page.data.map((row) => {
      const actor = row.actorId ? actors.get(row.actorId) : undefined;
      return {
        id: row.id,
        createdAt: row.createdAt.toISOString(),
        actorId: row.actorId,
        actor: actor ? { name: actor.name, email: actor.email } : null,
        action: row.action,
        target: row.targetType && row.targetId ? { type: row.targetType, id: row.targetId } : null,
        reason: row.reason,
        details: (row.details as Record<string, unknown> | null) ?? null,
        ipAddress: row.ipAddress,
      };
    }),
    nextCursor: page.nextCursor,
  };
}
