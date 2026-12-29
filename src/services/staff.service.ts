import type { User } from "../generated/prisma/client.js";
import { db } from "../lib/db.js";
import { ALL_PERMISSIONS, isPermission, type Permission } from "../lib/permissions.js";

/** What a staff user may do, worked out from their profile and role. */
export interface StaffAccess {
  superAdmin: boolean;
  role: { id: string; name: string } | null;
  permissions: Permission[];
}

/** For routes only super admins may use, such as managing staff. */
export const SUPER_ADMIN = "superAdmin";
export type StaffNeed = Permission | typeof SUPER_ADMIN;

/**
 * The user's staff access, or null for a member (or a staff user without a profile, who
 * may do nothing). Read fresh each time, so a role change works at once.
 */
export async function staffAccess(user: Pick<User, "id" | "kind">): Promise<StaffAccess | null> {
  if (user.kind !== "staff") return null;
  const profile = await db.staffProfile.findUnique({ where: { userId: user.id }, include: { role: true } });
  if (!profile) return null;
  const role = profile.role ? { id: profile.role.id, name: profile.role.name } : null;
  if (profile.superAdmin) return { superAdmin: true, role, permissions: [...ALL_PERMISSIONS] };
  // Kept in the code's order, without names the code no longer has.
  const listed = new Set(profile.role?.permissions ?? []);
  return { superAdmin: false, role, permissions: ALL_PERMISSIONS.filter((p) => listed.has(p) && isPermission(p)) };
}

export function allows(access: StaffAccess, need: StaffNeed): boolean {
  return need === SUPER_ADMIN ? access.superAdmin : access.permissions.includes(need);
}
