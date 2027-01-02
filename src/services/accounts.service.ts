import type { AccountRole, HiringAccount, User } from "../generated/prisma/client.js";
import { db } from "../lib/db.js";
import { domainInQuery, websiteDomain } from "../lib/domains.js";
import { IMAGE_TYPES } from "../lib/file-types.js";
import { HttpError } from "../lib/http.js";
import type { CreateAccountInput, UpdateAccountInput } from "../schemas/accounts.schema.js";
import { documents } from "./documents.service.js";

/** How many hiring accounts one person can own, against spam. */
export const MAX_OWNED_ACCOUNTS = 5;

/** A hiring account as its members see it, with the caller's role. */
export function accountView(account: HiringAccount, role: AccountRole) {
  return {
    id: account.id,
    kind: account.kind,
    name: account.name,
    slug: account.slug,
    website: account.website,
    domain: account.domain,
    industry: account.industry,
    size: account.size as "1-10" | "11-50" | "51-200" | "201-500" | "501-1000" | "1001+" | null,
    location: account.location,
    about: account.about,
    logoUrl: logoUrl(account),
    verification: account.verification,
    verifiedAt: account.verifiedAt?.toISOString() ?? null,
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
  const domain = domainFor("website" in input ? input.website : undefined);
  // Domain verification was for the old domain. (Staff verification stays: staff checked the company.)
  const unverify =
    account.verification === "domain" && "domain" in domain && domain.domain !== account.domain
      ? { verification: "unverified" as const, verifiedAt: null }
      : {};
  const updated = await db.hiringAccount.update({
    where: { id: account.id },
    data: { ...input, ...domain, ...unverify },
  });
  return accountView(updated, role);
}

export const MAX_LOGO_BYTES = 2 * 1024 * 1024;

const noLogos = () => new HttpError(409, "Individual hiring accounts don't have logos");

/** Stores a new logo for a company or agency, and deletes the one it replaces. */
export async function setLogo(account: HiringAccount, role: AccountRole, file: { buffer: Buffer; originalName: string }) {
  if (account.kind === "individual") throw noLogos();
  const { document } = await documents.store({ type: "account", id: account.id }, file, {
    types: IMAGE_TYPES,
    maxBytes: MAX_LOGO_BYTES,
    status: "processed",
    noun: "Logos",
  });
  const updated = await db.hiringAccount.update({ where: { id: account.id }, data: { logoId: document.id } });
  // The same image again is stored once, so it may be the current logo.
  if (account.logoId && account.logoId !== document.id) await removeDocument(account.logoId);
  return accountView(updated, role);
}

/** Removes the logo, if there is one. */
export async function removeLogo(account: HiringAccount): Promise<void> {
  if (!account.logoId) return;
  await db.hiringAccount.update({ where: { id: account.id }, data: { logoId: null } });
  await removeDocument(account.logoId);
}

async function removeDocument(id: string) {
  const document = await db.document.findUnique({ where: { id } });
  if (document) await documents.remove(document);
}

/** A 5-minute link to the account's logo, for anyone; null if it has none. */
export async function logoLink(accountId: string) {
  const account = await db.hiringAccount.findUnique({ where: { id: accountId }, include: { logo: true } });
  return account?.logo ? documents.downloadLink(account.logo) : null;
}

export const LOOKUP_LIMIT = 10;

/**
 * Finds companies and agencies, so someone can ask to join one instead of making a
 * duplicate: accounts at the domain the query names first (verified ones first), then
 * names containing the query. Only active accounts; never individuals.
 */
export async function lookupAccounts(query: string) {
  const findable = { kind: { in: ["company", "agency"] as ("company" | "agency")[] }, status: "active" as const };
  const domain = domainInQuery(query);
  const atDomain = domain
    ? await db.hiringAccount.findMany({
        where: { ...findable, domain },
        orderBy: [{ verification: "desc" }, { name: "asc" }],
        take: LOOKUP_LIMIT,
      })
    : [];
  // Names containing the query, and for a domain its first part: acme.ng also finds
  // "Acme Foods". Not a part shorter than 3 letters, which would match almost anything.
  const names = [query];
  const label = domain?.split(".")[0];
  if (label && label.length >= 3) names.push(label);
  const named =
    atDomain.length < LOOKUP_LIMIT
      ? await db.hiringAccount.findMany({
          where: {
            ...findable,
            id: { notIn: atDomain.map((a) => a.id) },
            OR: names.map((name) => ({ name: { contains: escapeLike(name), mode: "insensitive" as const } })),
          },
          orderBy: [{ verification: "desc" }, { name: "asc" }],
          take: LOOKUP_LIMIT - atDomain.length,
        })
      : [];
  return {
    data: [...atDomain, ...named].map((a) => ({
      id: a.id,
      kind: a.kind as "company" | "agency",
      name: a.name,
      domain: a.domain,
      location: a.location,
      verification: a.verification,
      logoUrl: logoUrl(a),
    })),
  };
}

/** Makes LIKE's wildcards (% and _) and its escape character match themselves. */
function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, (c) => `\\${c}`);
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
