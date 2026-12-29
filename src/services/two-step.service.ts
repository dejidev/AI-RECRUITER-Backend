import type { User } from "../generated/prisma/client.js";
import { db } from "../lib/db.js";
import { decrypt, encrypt } from "../lib/encryption.js";
import { fieldError, HttpError } from "../lib/http.js";
import { verifyPassword } from "../lib/password.js";
import { queueEmail, sendJob } from "../lib/queue.js";
import { hashRecoveryCode, newRecoveryCodes } from "../lib/recovery-codes.js";
import { base32, matchingStep, newTotpSecret, otpauthUrl } from "../lib/totp.js";

/*
 * Two-step verification with an authenticator app, and recovery codes for when the phone
 * is lost. The secret lives on the user's row, encrypted for that user.
 */

const secretContext = (userId: string) => `two-step secret for ${userId}`;
const alreadyOn = () => new HttpError(409, "Two-step verification is already on");

export async function twoStepStatus(user: User) {
  const enabled = user.twoStepEnabledAt !== null;
  return {
    enabled,
    enabledAt: user.twoStepEnabledAt?.toISOString() ?? null,
    recoveryCodesLeft: enabled ? await db.recoveryCode.count({ where: { userId: user.id } }) : 0,
  };
}

/**
 * Starts setting up: a new secret for the authenticator app, replacing any from an earlier
 * setup that wasn't finished. Two-step isn't on until enableTwoStep.
 */
export async function setUpTwoStep(user: User): Promise<{ secret: string; otpauthUrl: string }> {
  const secret = newTotpSecret();
  const { count } = await db.user.updateMany({
    where: { id: user.id, twoStepEnabledAt: null },
    data: { twoStepSecret: encrypt(secret, secretContext(user.id)), twoStepLastStep: null },
  });
  if (count === 0) throw alreadyOn();
  return { secret: base32(secret), otpauthUrl: otpauthUrl(secret, user.email) };
}

/**
 * Checks a code from the authenticator app. A code that works is used up: its step is
 * recorded, and no code from that step or before works again.
 */
export async function useAuthenticatorCode(
  user: Pick<User, "id" | "twoStepSecret" | "twoStepLastStep">,
  code: string,
): Promise<boolean> {
  if (!user.twoStepSecret) return false;
  const secret = decrypt(user.twoStepSecret, secretContext(user.id));
  const step = matchingStep(secret, code, new Date(), user.twoStepLastStep);
  if (step === null) return false;
  // Whoever records the step first has used the code.
  const { count } = await db.user.updateMany({
    where: { id: user.id, OR: [{ twoStepLastStep: null }, { twoStepLastStep: { lt: step } }] },
    data: { twoStepLastStep: step },
  });
  return count === 1;
}

/** Turns two-step on, with the password and a code from the app. Returns the recovery codes, once. */
export async function enableTwoStep(user: User, input: { password: string; code: string }): Promise<{ recoveryCodes: string[] }> {
  if (user.twoStepEnabledAt) throw alreadyOn();
  if (!user.twoStepSecret) throw new HttpError(409, "Start the setup first, to get a secret for your authenticator app");
  if (!(await verifyPassword(input.password, user.passwordHash))) throw fieldError("password", "is wrong");
  if (!(await useAuthenticatorCode(user, input.code))) throw fieldError("code", "is wrong or expired");

  // Only the request that turns it on writes recovery codes. Should writing them fail, the
  // app still works, and new codes can be made.
  const { count } = await db.user.updateMany({
    where: { id: user.id, twoStepEnabledAt: null, twoStepSecret: user.twoStepSecret },
    data: { twoStepEnabledAt: new Date() },
  });
  if (count === 0) throw alreadyOn();
  const recoveryCodes = await replaceRecoveryCodes(user.id);
  await queueEmail(() => sendJob("email.two-step", { userId: user.id, event: "on" }), "enable-two-step");
  return { recoveryCodes };
}

/** Uses a recovery code: true if it was one of the user's, and it's now gone. */
export async function useRecoveryCode(userId: string, typed: string): Promise<boolean> {
  const codeHash = hashRecoveryCode(typed);
  if (!codeHash) return false;
  const { count } = await db.recoveryCode.deleteMany({ where: { userId, codeHash } });
  return count === 1;
}

/** Checks an authenticator code or a recovery code, whichever was sent. Throws a 400 on its field. */
async function checkSecondFactor(user: User, input: { code?: string | undefined; recoveryCode?: string | undefined }) {
  if (input.code !== undefined) {
    if (!(await useAuthenticatorCode(user, input.code))) throw fieldError("code", "is wrong or expired");
  } else if (!(await useRecoveryCode(user.id, input.recoveryCode ?? ""))) {
    throw fieldError("recoveryCode", "is wrong or used");
  }
}

const off = () => new HttpError(409, "Two-step verification is off");

/** Replaces the recovery codes, with a code from the app. Returns the new ones, once. */
export async function newRecoveryCodesFor(user: User, code: string): Promise<{ recoveryCodes: string[] }> {
  if (!user.twoStepEnabledAt) throw off();
  if (!(await useAuthenticatorCode(user, code))) throw fieldError("code", "is wrong or expired");
  const recoveryCodes = await replaceRecoveryCodes(user.id);
  await queueEmail(() => sendJob("email.two-step", { userId: user.id, event: "new-recovery-codes" }), "recovery-codes");
  return { recoveryCodes };
}

/**
 * Turns two-step off, with the password and a code from the app or a recovery code (for a
 * lost phone). Staff must keep it on.
 */
export async function disableTwoStep(
  user: User,
  input: { password: string; code?: string | undefined; recoveryCode?: string | undefined },
): Promise<void> {
  if (user.kind === "staff") throw new HttpError(403, "Staff accounts must keep two-step verification on");
  if (!user.twoStepEnabledAt) throw off();
  if (!(await verifyPassword(input.password, user.passwordHash))) throw fieldError("password", "is wrong");
  await checkSecondFactor(user, input);
  await db.$transaction([
    db.user.update({
      where: { id: user.id },
      data: { twoStepSecret: null, twoStepEnabledAt: null, twoStepLastStep: null },
    }),
    db.recoveryCode.deleteMany({ where: { userId: user.id } }),
    db.signInChallenge.deleteMany({ where: { userId: user.id } }),
  ]);
  await queueEmail(() => sendJob("email.two-step", { userId: user.id, event: "off" }), "disable-two-step");
}

/**
 * The second step of a sign-in: true if the code or recovery code is right (and now used).
 * A recovery code tells the owner, with how many are left.
 */
export async function passesSecondStep(
  user: User,
  input: { code?: string | undefined; recoveryCode?: string | undefined },
): Promise<boolean> {
  if (input.code !== undefined) return useAuthenticatorCode(user, input.code);
  if (!(await useRecoveryCode(user.id, input.recoveryCode ?? ""))) return false;
  await queueEmail(() => sendJob("email.two-step", { userId: user.id, event: "recovery-code-used" }), "sign-in");
  return true;
}

async function replaceRecoveryCodes(userId: string): Promise<string[]> {
  const codes = newRecoveryCodes();
  await db.$transaction([
    db.recoveryCode.deleteMany({ where: { userId } }),
    db.recoveryCode.createMany({ data: codes.map((code) => ({ userId, codeHash: hashRecoveryCode(code) ?? "" })) }),
  ]);
  return codes;
}
