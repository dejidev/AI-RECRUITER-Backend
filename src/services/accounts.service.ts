import type { AccountRole, HiringAccount, User } from "../generated/prisma/client.js";
import { db } from "../lib/db.js";
import { websiteDomain } from "../lib/domains.js";
import { HttpError } from "../lib/http.js";
import type { CreateAccountInput, UpdateAccountInput } from "../schemas/accounts.schema.js";

/** How many hiring accounts one person can own, against spam. */
export const MAX_OWNED_ACCOUNTS = 5;

/** A hiring account as its members see it, with the caller's role. */
export function accountView(account: HiringAccount, role: AccountRole) {
  return {
    id: account.id,
    kind: account.kind,
    name: account.name,
    website: account.website,
    domain: account.domain,
    industry: account.industry,
    size: account.size as "1-10" | "11-50" | "51-200" | "201-500" | "501-1000" | "1001+" | null,
    location: account.location,
    about: account.about,
    logoUrl: logoUrl(account),
    verification: account.verification,
    status: account.status,
    createdAt: account.createdAt.toISOString(),
    role,
  };
}

/** The logo's public address, versioned by the logo's id so caches never show an old one. */
export function logoUrl(account: Pick<HiringAccount, "id" | "logoId">): string | null {
  return account.logoId ? `/v1/accounts/${account.id}/logo?v=${account.logoId}` : null;
}

/** The domain goes with the website, so it's set wherever the website is (undefined: unchanged). */
export function domainFor(website: string | null | undefined): { domain?: string | null } {
  return website === undefined ? {} : { domain: website ? websiteDomain(website) : null };
}

/** Creates a hiring account owned by the user. */
export async function createAccount(user: User, input: CreateAccountInput) {
  if (user.kind === "staff") throw new HttpError(403, "Staff accounts can't create hiring accounts");
  const owned = await db.membership.count({ where: { userId: user.id, role: "owner" } });
  if (owned >= MAX_OWNED_ACCOUNTS) {
    throw new HttpError(409, `You can own at most ${MAX_OWNED_ACCOUNTS} hiring accounts`);
  }
  const account = await db.hiringAccount.create({
    data: {
      ...input,
      ...domainFor("website" in input ? input.website : undefined),
      members: { create: { userId: user.id, role: "owner" } },
    },
  });
  return accountView(account, "owner");
}

/** Changes the profile: only the fields given. A new website brings its domain. */
export async function updateAccount(account: HiringAccount, role: AccountRole, input: UpdateAccountInput) {
  const updated = await db.hiringAccount.update({
    where: { id: account.id },
    data: { ...input, ...domainFor("website" in input ? input.website : undefined) },
  });
  return accountView(updated, role);
}

/** The hiring accounts the user is in, oldest membership first. */
export async function listMyAccounts(userId: string) {
  const memberships = await db.membership.findMany({
    where: { userId },
    include: { account: true },
    orderBy: { createdAt: "asc" },
  });
  return { data: memberships.map((m) => accountView(m.account, m.role)) };
}

/** The user's membership of the account, with the account, or null if they aren't in it. */
export function findMembership(accountId: string, userId: string) {
  return db.membership.findUnique({ where: { accountId_userId: { accountId, userId } }, include: { account: true } });
}
