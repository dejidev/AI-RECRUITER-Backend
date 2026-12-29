import { z } from "zod";
import { ALL_PERMISSIONS, PERMISSIONS } from "../lib/permissions.js";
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
