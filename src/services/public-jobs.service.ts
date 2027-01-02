import type { HiringAccount, JobStatus } from "../generated/prisma/client.js";
import { db } from "../lib/db.js";
import { HttpError } from "../lib/http.js";
import { EMPLOYER_PAGE_JOBS } from "../schemas/public-jobs.schema.js";
import { logoUrl } from "./accounts.service.js";
import { jobInclude, locationsView, type JobRow } from "./jobs.service.js";

/*
 * The job board as everyone sees it, with no sign-in. Only open jobs (published, or paused
 * and saying so) from active hiring accounts, and only what's meant for applicants: never the
 * lead, the team, the stages, staff notes, the scam check's matches or dealbreaker answers.
 */

/** Jobs whose page opens. Paused ones show, without the apply button. */
const OPEN: JobStatus[] = ["published", "paused"];

type Employer = Pick<HiringAccount, "id" | "slug" | "name" | "kind" | "verification" | "logoId">;

export const publicInclude = {
  ...jobInclude,
  account: { select: { id: true, slug: true, name: true, kind: true, verification: true, logoId: true, status: true } },
  questions: { orderBy: { position: "asc" as const }, select: { id: true, prompt: true, type: true, required: true, options: true } },
};

type PublicJobRow = JobRow & {
  account: Employer;
  questions: { id: string; prompt: string; type: "yes_no" | "single_choice" | "multiple_choice" | "short_text"; required: boolean; options: string[] }[];
};

/** Who's hiring. Individuals show their first name only, and no picture. */
export function employerView(account: Employer) {
  const individual = account.kind === "individual";
  return {
    slug: account.slug,
    name: individual ? account.name.trim().split(/\s+/)[0]! : account.name,
    kind: account.kind,
    verified: account.verification !== "unverified",
    logoUrl: individual ? null : logoUrl(account),
  };
}

/** An agency's client: its name, unless the agency keeps it confidential. */
function clientView(client: JobRow["client"]) {
  if (!client) return null;
  return client.confidential ? { name: null, confidential: true } : { name: client.name, confidential: false };
}

function payView(job: Pick<JobRow, "showPay" | "payMin" | "payMax" | "currency" | "payPeriod">) {
  if (!job.showPay || (job.payMin === null && job.payMax === null)) return null;
  return { min: job.payMin, max: job.payMax, currency: job.currency, period: job.payPeriod };
}

export function publicJobView(job: PublicJobRow) {
  return {
    id: job.id,
    status: job.status as "published" | "paused",
    acceptingApplications: job.status === "published",
    title: job.title,
    employer: employerView(job.account),
    client: clientView(job.client),
    category: job.category,
    employmentType: job.employmentType,
    workArrangement: job.workArrangement,
    locations: locationsView(job.locations),
    remoteCountries: job.remoteCountries,
    remoteTimeZones: job.remoteTimeZones,
    seniority: job.seniority,
    minYearsExperience: job.minYearsExperience,
    description: job.description,
    responsibilities: job.responsibilities,
    mustHaves: job.mustHaves,
    niceToHaves: job.niceToHaves,
    skills: job.skills,
    educationLevel: job.educationLevel,
    certifications: job.certifications,
    languages: job.languages,
    pay: payView(job),
    benefits: job.benefits,
    deadline: job.deadline?.toISOString().slice(0, 10) ?? null,
    openings: job.openings,
    coverLetter: job.coverLetter,
    profileInsteadOfCv: job.profileInsteadOfCv,
    visaSponsorship: job.visaSponsorship,
    relocationSupport: job.relocationSupport,
    applyMode: job.applyMode,
    externalUrl: job.externalUrl,
    questions: job.questions,
    publishedAt: job.publishedAt!.toISOString(),
    updatedAt: job.updatedAt.toISOString(),
  };
}

const notFound = () => new HttpError(404, "There is no open job with this id");

/**
 * An open job's page. A closed or expired one answers 410, so old links say the job has
 * ended; drafts, jobs in review and jobs of accounts that can't post are 404, as if they
 * didn't exist.
 */
export async function getPublicJob(jobId: string) {
  const job = await db.job.findUnique({ where: { id: jobId }, include: publicInclude });
  if (!job || job.account.status !== "active") throw notFound();
  if (job.status === "closed") throw new HttpError(410, "This job has closed: the employer isn't hiring for it any more");
  if (job.status === "expired") throw new HttpError(410, "This job has expired: its deadline has passed");
  if (!OPEN.includes(job.status)) throw notFound();
  return publicJobView(job);
}

/** What a list of jobs needs: the job board's search and employers' pages. */
export const summaryInclude = {
  client: jobInclude.client,
  category: jobInclude.category,
  locations: jobInclude.locations,
  account: publicInclude.account,
};

type SummaryRow = Pick<
  JobRow,
  "id" | "title" | "client" | "category" | "employmentType" | "workArrangement" | "locations" | "seniority" | "showPay" | "payMin" | "payMax" | "currency" | "payPeriod" | "deadline" | "publishedAt"
> & { account: Employer };

export function publicJobSummaryView(job: SummaryRow) {
  return {
    id: job.id,
    title: job.title,
    employer: employerView(job.account),
    client: clientView(job.client),
    category: job.category,
    employmentType: job.employmentType,
    workArrangement: job.workArrangement,
    locations: locationsView(job.locations),
    seniority: job.seniority,
    pay: payView(job),
    deadline: job.deadline?.toISOString().slice(0, 10) ?? null,
    publishedAt: job.publishedAt!.toISOString(),
  };
}

/** An employer's public page, with its newest live jobs. Accounts that can't post have none. */
export async function getEmployerPage(slug: string) {
  const account = await db.hiringAccount.findUnique({ where: { slug } });
  if (!account || account.status !== "active") throw new HttpError(404, "There is no employer at this address");
  const live = { accountId: account.id, status: "published" as const };
  const [jobs, openJobs] = await Promise.all([
    db.job.findMany({ where: live, orderBy: [{ publishedAt: "desc" }, { id: "desc" }], take: EMPLOYER_PAGE_JOBS, include: summaryInclude }),
    db.job.count({ where: live }),
  ]);
  const individual = account.kind === "individual";
  return {
    ...employerView(account),
    // An individual shows their first name and area only.
    website: individual ? null : account.website,
    industry: individual ? null : account.industry,
    size: individual ? null : (account.size as "1-10" | "11-50" | "51-200" | "201-500" | "501-1000" | "1001+" | null),
    location: account.location,
    about: individual ? null : account.about,
    openJobs,
    jobs: jobs.map(publicJobSummaryView),
  };
}
