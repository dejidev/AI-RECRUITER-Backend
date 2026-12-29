import type { AccountRole } from "../src/generated/prisma/client.js";
import { db } from "../src/lib/db.js";
import { hashPassword } from "../src/lib/password.js";
import { call, signedInUser, signIn, TEST_PASSWORD, testEmails } from "./api.js";

/*
 * Helpers for the team tests: hiring accounts with members in each role, made directly in
 * the database where a test doesn't need to go through invitations.
 */

/** A user who never signs in, made directly. */
export async function plainUser(emails: ReturnType<typeof testEmails>, name = "Bola Ade") {
  return db.user.create({ data: { email: emails.next(), name, passwordHash: "not a real hash" } });
}

export async function addMember(accountId: string, userId: string, role: AccountRole, leadId: string | null = null) {
  return db.membership.create({ data: { accountId, userId, role, leadId } });
}

/** A signed-in owner and their new company. */
export async function ownerWithCompany(base: string, emails: ReturnType<typeof testEmails>, accountIds: string[]) {
  const owner = await signedInUser(base, emails);
  const res = await call(base, "/v1/accounts", { token: owner.accessToken, body: { kind: "company", name: "Team Test Ltd" } });
  if (res.status !== 201) throw new Error(`creating the account answered ${res.status}`);
  accountIds.push(res.body.id);
  return { owner, accountId: res.body.id as string };
}

let passwordHash: Promise<string> | undefined;

/**
 * A member with a confirmed email, signed in: made directly (one request instead of
 * sign-up's several), with the test password.
 */
export async function signedInMember(
  base: string,
  emails: ReturnType<typeof testEmails>,
  accountId: string,
  role: AccountRole,
  leadId: string | null = null,
) {
  const user = await signedInAs(base, emails.next(), { name: `Member ${role}` });
  const membership = await addMember(accountId, user.userId, role, leadId);
  return { ...user, membershipId: membership.id };
}

/** A user with this address, made directly with the test password, and signed in. */
export async function signedInAs(base: string, email: string, options: { name?: string; verified?: boolean } = {}) {
  passwordHash ??= hashPassword(TEST_PASSWORD);
  await db.user.create({
    data: {
      email,
      name: options.name ?? "Chidi Eze",
      passwordHash: await passwordHash,
      emailVerifiedAt: options.verified === false ? null : new Date(),
    },
  });
  return signIn(base, email);
}

/** Confirms a user's email, as following the link from sign-up would. */
export async function confirmEmail(userId: string) {
  await db.user.update({ where: { id: userId }, data: { emailVerifiedAt: new Date() } });
}
