import { z } from "zod";
import { pageQuery } from "../lib/pagination.js";
import { ALL_PERMISSIONS, PERMISSIONS } from "../lib/permissions.js";
import { AUDIT_ACTION_NAMES, AUDIT_ACTIONS } from "../lib/audit-actions.js";
import { id } from "./common.schema.js";

export const permissionName = z.enum(ALL_PERMISSIONS as [string, ...string[]]).meta({
  id: "Permission",
  description: Object.entries(PERMISSIONS)
    .map(([name, description]) => `\`${name}\`: ${description}.`)
    .join(" "),
});

export const staffMeBody = z
  .strictObject({
    userId: id,
    superAdmin: z.boolean().meta({ description: "Super admins have every permission, and manage staff and roles." }),
    role: z.strictObject({ id, name: z.string() }).nullable().meta({ description: "`null` for a super admin without one." }),
    permissions: z.array(permissionName).meta({ description: "What this staff member may do. Show only the tools these allow." }),
  })
  .meta({ id: "StaffMe" });

export const userParams = z.object({ userId: id });

/** For staff actions that change someone's account: why, for the audit log. */
export const reasonBody = z.strictObject({
  reason: z
    .string()
    .trim()
    .min(1, "is required")
    .max(1000, "must be 1000 characters or fewer")
    .meta({ description: "Why, for the audit log: such as how the user's identity was checked, and the support ticket." }),
});

export const permissionsBody = z.strictObject({
  permissions: z.array(z.strictObject({ name: permissionName, description: z.string() })),
});

const auditAction = z.enum(AUDIT_ACTION_NAMES as [string, ...string[]]).meta({
  id: "AuditAction",
  description: Object.entries(AUDIT_ACTIONS)
    .map(([name, description]) => `\`${name}\`: ${description}.`)
    .join(" "),
});

export const auditLogQuery = pageQuery.extend({
  actorId: id.optional().meta({ description: "Only this staff member's actions." }),
  action: auditAction.optional().meta({ description: "Only this action." }),
  targetId: id.optional().meta({ description: "Only actions on this record, such as a user or a job." }),
});

export const auditEntryBody = z
  .strictObject({
    id,
    createdAt: z.iso.datetime(),
    actorId: id.nullable().meta({ description: "Who acted; `null` for a script." }),
    actor: z
      .strictObject({ name: z.string(), email: z.string() })
      .nullable()
      .meta({ description: "The actor's account as it is now; `null` for a script, or if the account is gone." }),
    action: auditAction,
    target: z.strictObject({ type: z.string(), id }).nullable().meta({ description: "What it was done to: a `user` or a `job`." }),
    reason: z.string().nullable(),
    details: z.record(z.string(), z.unknown()).nullable().meta({ description: "Anything else recorded, such as what changed." }),
    ipAddress: z.string().nullable(),
  })
  .meta({ id: "AuditEntry" });
