import type { HiringAccountKind, HiringAccountStatus, HiringAccountVerification, Prisma } from "../src/generated/prisma/client.js";
import { db } from "../src/lib/db.js";
import { dateInLagos } from "../src/schemas/jobs.schema.js";
import type { testEmails } from "./api.js";
import { addMember, plainUser } from "./team.js";

/*
 * Helpers for the job board tests: employers and jobs made directly in the database, since
 * those tests are about what the board shows, not how jobs get there.
 */

/** A day from today in Lagos, as a deadline: `day(20)` is twenty days from now. */
export const day = (days: number) => new Date(`${dateInLagos(new Date(Date.now() + days * 86_400_000))}T00:00:00Z`);

export type Employer = { accountId: string; leadId: string; slug: string };

/** Employers and jobs for one test file, cleaned up with its `accountIds`. */
export function boardHelpers(emails: ReturnType<typeof testEmails>, accountIds: string[]) {
  /** A hiring account, verified unless told otherwise, with an owner who leads its jobs. */
  async function employer(
    name: string,
    options: {
      kind?: HiringAccountKind;
      verification?: HiringAccountVerification;
      status?: HiringAccountStatus;
      profile?: { website?: string; industry?: string; size?: string; location?: string; about?: string };
    } = {},
  ): Promise<Employer> {
    const verification = options.verification ?? "domain";
    const account = await db.hiringAccount.create({
      data: {
        name,
        kind: options.kind ?? "company",
        verification,
        verifiedAt: verification === "unverified" ? null : new Date(),
        status: options.status ?? "active",
        ...options.profile,
      },
    });
    accountIds.push(account.id);
    const owner = await plainUser(emails);
    const lead = await addMember(account.id, owner.id, "owner");
    return { accountId: account.id, leadId: lead.id, slug: account.slug };
  }

  const OPEN = {
    title: "Backend developer",
    status: "published",
    description:
      "We're looking for a backend developer to build and run the APIs behind our payments app, working with a small team in Ikeja.",
    categoryId: "software-development",
    employmentType: "full_time",
    workArrangement: "on_site",
  } as const;

  /** A job, live unless the data says otherwise, in Lagos. */
  async function job(owner: Pick<Employer, "accountId" | "leadId">, data: Partial<Prisma.JobUncheckedCreateInput> = {}) {
    const { id } = await db.job.create({
      data: {
        accountId: owner.accountId,
        leadId: owner.leadId,
        ...OPEN,
        publishedAt: new Date(),
        deadline: day(20),
        locations: { create: [{ locationId: "NG-LA" }] },
        ...data,
      },
      select: { id: true },
    });
    return id;
  }

  return { employer, job };
}
