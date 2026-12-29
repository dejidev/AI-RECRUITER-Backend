import { randomUUID } from "node:crypto";
import { db } from "../src/lib/db.js";
import { codeAt, stepAt } from "../src/lib/totp.js";
import { call, signedInUser, TEST_PASSWORD, type testEmails } from "./api.js";

/** Reads a base32 secret back into bytes, as an authenticator app does. */
export function fromBase32(secret: string): Buffer {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const c of secret) bits += alphabet.indexOf(c).toString(2).padStart(5, "0");
  return Buffer.from(bits.match(/.{8}/g)?.map((b) => parseInt(b, 2)) ?? []);
}

/** The code an authenticator app with this secret shows now. */
export const codeNow = (secret: string) => codeAt(fromBase32(secret), stepAt(new Date()));

/** Turns two-step on through the API; returns the secret, for codes later. */
export async function turnOnTwoStep(base: string, accessToken: string): Promise<string> {
  const setUp = await call(base, "/v1/me/two-step/setup", { method: "POST", token: accessToken });
  const secret = setUp.body.secret as string;
  const on = await call(base, "/v1/me/two-step/enable", { token: accessToken, body: { password: TEST_PASSWORD, code: codeNow(secret) } });
  if (on.status !== 200) throw new Error(`turning two-step on answered ${on.status}`);
  return secret;
}

export const TEST_ROLE_PREFIX = "test-role-";

/** The roles this test file made, for deleteTestRoles. */
const madeRoles: string[] = [];

/**
 * A signed-in staff user. Signs up and in as a member, then becomes staff: a super admin,
 * or with a new role listing these permissions. Two-step is turned on unless twoStep is false.
 */
export async function staffUser(
  base: string,
  emails: ReturnType<typeof testEmails>,
  options: { permissions?: string[]; superAdmin?: boolean; twoStep?: boolean } = {},
) {
  const user = await signedInUser(base, emails);
  const superAdmin = options.superAdmin ?? false;
  const role = superAdmin
    ? null
    : await db.staffRole.create({ data: { name: TEST_ROLE_PREFIX + randomUUID(), permissions: options.permissions ?? [] } });
  if (role) madeRoles.push(role.id);
  await db.user.update({
    where: { id: user.userId },
    data: { kind: "staff", staffProfile: { create: { superAdmin, roleId: role?.id ?? null } } },
  });
  const secret = options.twoStep === false ? null : await turnOnTwoStep(base, user.accessToken);
  return { ...user, role, secret };
}

/**
 * Deletes the roles staffUser made in this test file. Run after deleting the users. Only
 * this file's: test files run at once, and another's new role has no staff for a moment.
 */
export async function deleteTestRoles() {
  await db.staffRole.deleteMany({ where: { id: { in: madeRoles } } });
}
