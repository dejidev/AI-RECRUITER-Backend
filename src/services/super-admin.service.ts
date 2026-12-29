import { z } from "zod";
import { Prisma } from "../generated/prisma/client.js";
import { db } from "../lib/db.js";
import { HttpError } from "../lib/http.js";
import { hashPassword } from "../lib/password.js";
import { email, newPassword } from "../schemas/auth.schema.js";
import { name } from "../schemas/me.schema.js";
import { auditData } from "./audit.service.js";
import { checkNewPassword } from "./passwords.service.js";

export const superAdminInput = z.strictObject({ email, name, password: newPassword });

const taken = () => new HttpError(409, "This address already has an account. Staff need an address of their own");

/**
 * Creates a super admin, for scripts/create-super-admin.ts: a staff account with every
 * permission, which then makes the other staff. The address must be new, as staff accounts
 * are separate from member ones. The audit log records it with no actor. Two-step
 * verification is turned on at the first sign-in; staff tools stay closed until it is.
 */
export async function createSuperAdmin(input: { email: string; name: string; password: string }) {
  const { email, name, password } = superAdminInput.parse(input);
  await checkNewPassword(password, email);
  if (await db.user.findUnique({ where: { email }, select: { id: true } })) throw taken();
  const passwordHash = await hashPassword(password);
  try {
    // A long wait to start: the script may run far from the database.
    return await db.$transaction(
      async (tx) => {
        const user = await tx.user.create({
          data: { email, name, passwordHash, kind: "staff", staffProfile: { create: { superAdmin: true } } },
          select: { id: true, email: true },
        });
        await tx.auditLog.create({
          data: auditData({ actorId: null, action: "staff.create-super-admin", target: { type: "user", id: user.id } }),
        });
        return user;
      },
      { maxWait: 20_000, timeout: 60_000 },
    );
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") throw taken();
    throw err;
  }
}
