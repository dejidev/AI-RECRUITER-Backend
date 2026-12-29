import { db } from "../lib/db.js";
import { HttpError } from "../lib/http.js";
import { queueEmail, sendJob } from "../lib/queue.js";
import { audit } from "./audit.service.js";
import type { StaffAccess } from "./staff.service.js";

/** The staff member acting, for the checks and the audit log. */
export interface Actor {
  userId: string;
  access: StaffAccess;
  ipAddress: string | null;
}

/**
 * Turns off two-step verification for a user who lost both the phone and the recovery
 * codes, once staff have checked who they are. Signs them out everywhere, records why, and
 * emails them. Only a super admin can do it to a staff member, and nobody to themselves.
 */
export async function resetTwoStep(actor: Actor, userId: string, reason: string): Promise<void> {
  if (userId === actor.userId) throw new HttpError(403, "You can't reset your own two-step verification");
  const user = await db.user.findUnique({ where: { id: userId }, select: { kind: true, twoStepEnabledAt: true } });
  if (!user) throw new HttpError(404, "There is no user with this id");
  if (user.kind === "staff" && !actor.access.superAdmin) {
    throw new HttpError(403, "Only a super admin can reset a staff member's two-step verification");
  }
  if (!user.twoStepEnabledAt) throw new HttpError(409, "Two-step verification is off already");
  await db.$transaction([
    db.user.update({ where: { id: userId }, data: { twoStepSecret: null, twoStepEnabledAt: null, twoStepLastStep: null } }),
    db.recoveryCode.deleteMany({ where: { userId } }),
    db.signInChallenge.deleteMany({ where: { userId } }),
    // The owner is locked out, so any session left is someone else's.
    db.session.deleteMany({ where: { userId } }),
    audit({
      actorId: actor.userId,
      action: "users.reset-two-step",
      target: { type: "user", id: userId },
      reason,
      ipAddress: actor.ipAddress,
    }),
  ]);
  await queueEmail(() => sendJob("email.two-step", { userId, event: "reset" }), "reset-two-step");
}
