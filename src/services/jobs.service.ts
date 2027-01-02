import type { Prisma } from "../generated/prisma/client.js";
import { can } from "../lib/account-permissions.js";
import { db } from "../lib/db.js";
import { fieldError, HttpError } from "../lib/http.js";
import { pageArgs, toPage } from "../lib/pagination.js";
import type { AccountAccess } from "../middleware/account.js";
import type { CreateJobInput, JobListQuery, UpdateJobInput } from "../schemas/jobs.schema.js";
import { dayToDate, FINAL_STATUSES, finishedJob, LIVE_STATUSES, recheckAfterEdit } from "./job-rules.js";
import { stagesForNewJob } from "./stages.service.js";

/*
 * Jobs. Leads and above create them; each has a lead who runs it. The owner and admins see
 * and edit every job and choose its lead; a lead hiring manager runs the jobs they lead.
 * Members on a job's team (team members and other leads) see it but don't edit it.
 */

export const jobInclude = {
  lead: { select: { id: true, user: { select: { name: true } } } },
  client: { select: { id: true, name: true, confidential: true } },
  category: { select: { id: true, name: true } },
  locations: { select: { location: { select: { id: true, name: true, parent: { select: { id: true, name: true } } } } } },
} satisfies Prisma.JobInclude;

export type JobRow = Prisma.JobGetPayload<{ include: typeof jobInclude }>;

/** What lists show: a few fields, without the long ones. */
const summarySelect = {
  id: true,
  status: true,
  title: true,
  employmentType: true,
  workArrangement: true,
  deadline: true,
  openings: true,
  applyMode: true,
  publishedAt: true,
  createdAt: true,
  updatedAt: true,
  ...jobInclude,
} satisfies Prisma.JobSelect;

type SummaryRow = Prisma.JobGetPayload<{ select: typeof summarySelect }>;

const collator = new Intl.Collator("en", { sensitivity: "base", numeric: true });

/** By state, then city: a state comes before its cities. */
export function locationsView(rows: JobRow["locations"]) {
  return rows
    .map(({ location }) => ({ id: location.id, name: location.name, state: location.parent }))
    .sort(
      (a, b) =>
        collator.compare(a.state?.name ?? a.name, b.state?.name ?? b.name) ||
        (a.state ? 1 : 0) - (b.state ? 1 : 0) ||
        collator.compare(a.name, b.name),
    );
}

function summaryView(job: SummaryRow, access: AccountAccess) {
  return {
    id: job.id,
    status: job.status,
    title: job.title,
    lead: { memberId: job.lead.id, name: job.lead.user.name },
    canEdit: canEditJob(access, { leadId: job.lead.id }),
    client: job.client,
    category: job.category,
    employmentType: job.employmentType,
    workArrangement: job.workArrangement,
    locations: locationsView(job.locations),
    deadline: job.deadline?.toISOString().slice(0, 10) ?? null,
    openings: job.openings,
    applyMode: job.applyMode,
    publishedAt: job.publishedAt?.toISOString() ?? null,
    createdAt: job.createdAt.toISOString(),
    updatedAt: job.updatedAt.toISOString(),
  };
}

/** A whole job. canEdit: whether the caller may change it (canEditJob; never for staff). */
export function jobView(job: JobRow, canEdit: boolean) {
  return {
    id: job.id,
    status: job.status,
    title: job.title,
    lead: { memberId: job.lead.id, name: job.lead.user.name },
    canEdit,
    client: job.client,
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
    payMin: job.payMin,
    payMax: job.payMax,
    currency: job.currency,
    payPeriod: job.payPeriod,
    showPay: job.showPay,
    benefits: job.benefits,
    deadline: job.deadline?.toISOString().slice(0, 10) ?? null,
    openings: job.openings,
    coverLetter: job.coverLetter,
    profileInsteadOfCv: job.profileInsteadOfCv,
    visaSponsorship: job.visaSponsorship,
    relocationSupport: job.relocationSupport,
    applyMode: job.applyMode,
    externalUrl: job.externalUrl,
    publishedAt: job.publishedAt?.toISOString() ?? null,
    reviewNote: job.reviewNote,
    closedAt: job.closedAt?.toISOString() ?? null,
    closeReason: job.closeReason,
    createdAt: job.createdAt.toISOString(),
    updatedAt: job.updatedAt.toISOString(),
  };
}

/** The fields whose rules depend on each other, as they will be once saved. */
interface Combined {
  workArrangement: string | null;
  remoteCountries: string[];
  remoteTimeZones: string[];
  applyMode: string;
  externalUrl: string | null;
  payMin: number | null;
  payMax: number | null;
}

function checkCombined(job: Combined) {
  const remote = job.workArrangement === "remote" || job.workArrangement === "hybrid";
  if (!remote && job.remoteCountries.length > 0) throw fieldError("remoteCountries", "is only for remote or hybrid jobs");
  if (!remote && job.remoteTimeZones.length > 0) throw fieldError("remoteTimeZones", "is only for remote or hybrid jobs");
  if (job.externalUrl && job.applyMode !== "external") throw fieldError("externalUrl", "is only for jobs that apply on another site (applyMode external)");
  if (job.payMin !== null && job.payMax !== null && job.payMin > job.payMax) throw fieldError("payMax", "must be at least payMin");
}

/** Who will lead the job: the caller unless they name someone, which only the owner and admins may. */
async function chooseLead(access: AccountAccess, leadId: string | undefined) {
  if (!leadId || leadId === access.membershipId) return access.membershipId;
  if (!can(access.role, "jobs.manage-all")) throw new HttpError(403, "Lead hiring managers lead their own jobs");
  const lead = await db.membership.findFirst({
    where: { id: leadId, accountId: access.account.id, role: "lead_hiring_manager" },
    select: { id: true },
  });
  if (!lead) throw fieldError("leadId", "must be a lead hiring manager in this account, or you");
  return lead.id;
}

/** Checks that the records a job names exist: its client (agencies only), category and locations. */
async function checkReferences(access: AccountAccess, input: { clientId?: string | null; categoryId?: string | null; locationIds?: string[] }) {
  if (input.clientId) {
    if (access.account.kind !== "agency") throw fieldError("clientId", "only agencies have clients");
    const client = await db.agencyClient.findFirst({ where: { id: input.clientId, accountId: access.account.id }, select: { id: true } });
    if (!client) throw fieldError("clientId", "is not one of this agency's clients");
  }
  if (input.categoryId) {
    const category = await db.category.findUnique({ where: { id: input.categoryId }, select: { id: true } });
    if (!category) throw fieldError("categoryId", "is not a category from GET /v1/meta/categories");
  }
  if (input.locationIds?.length) {
    const found = await db.location.findMany({ where: { id: { in: input.locationIds } }, select: { id: true } });
    const known = new Set(found.map((l) => l.id));
    const missing = input.locationIds.findIndex((locationId) => !known.has(locationId));
    if (missing >= 0) throw fieldError(`locationIds.${missing}`, "is not a location from GET /v1/meta/locations");
  }
}

/** Creates a draft, with a copy of the account's pipeline template. Only the title is required. */
export async function createJob(access: AccountAccess, input: CreateJobInput) {
  const { leadId, clientId, categoryId, locationIds = [], ...fields } = input;
  checkCombined({
    workArrangement: fields.workArrangement ?? null,
    remoteCountries: fields.remoteCountries ?? [],
    remoteTimeZones: fields.remoteTimeZones ?? [],
    applyMode: fields.applyMode ?? "on_platform",
    externalUrl: fields.externalUrl ?? null,
    payMin: fields.payMin ?? null,
    payMax: fields.payMax ?? null,
  });
  const lead = await chooseLead(access, leadId);
  await checkReferences(access, { clientId, categoryId, locationIds });

  const job = await db.job.create({
    data: {
      ...fields,
      deadline: fields.deadline === undefined ? undefined : dayToDate(fields.deadline),
      accountId: access.account.id,
      leadId: lead,
      clientId: clientId ?? null,
      categoryId: categoryId ?? null,
      locations: { create: locationIds.map((locationId) => ({ locationId })) },
      stages: { create: stagesForNewJob(access.account) },
    },
    include: jobInclude,
  });
  return jobView(job, true);
}

/**
 * The jobs the caller may see: every job for the owner and admins; for others, the jobs they
 * lead and the jobs whose team they're on (services/job-team.service.ts).
 */
function visibleTo(access: AccountAccess): Prisma.JobWhereInput {
  const inAccount = { accountId: access.account.id };
  if (can(access.role, "jobs.manage-all")) return inAccount;
  const onTeam = { team: { some: { membershipId: access.membershipId } } };
  if (can(access.role, "jobs.create")) return { ...inAccount, OR: [{ leadId: access.membershipId }, onTeam] };
  return { ...inAccount, ...onTeam };
}

/** A job the caller may see. Any other is a 404, as if it didn't exist. */
export async function findJob(access: AccountAccess, jobId: string) {
  const job = await db.job.findFirst({ where: { AND: [visibleTo(access), { id: jobId }] }, include: jobInclude });
  if (!job) throw new HttpError(404, "Job not found");
  return job;
}

/** Whether the caller edits this job: the owner and admins, and its lead. Its team only sees it. */
export function canEditJob(access: AccountAccess, job: { leadId: string }) {
  return can(access.role, "jobs.manage-all") || job.leadId === access.membershipId;
}

/**
 * A job the caller may edit, with its stages, questions and team. One they only see (they're
 * on its team) is a 403; one they can't see is a 404.
 */
export async function findEditableJob(access: AccountAccess, jobId: string) {
  const job = await findJob(access, jobId);
  if (!canEditJob(access, job)) throw new HttpError(403, "Only the job's lead, the owner and admins change it");
  return job;
}

/** A job the caller may change, and that isn't closed or expired: those don't change. */
export async function findChangeableJob(access: AccountAccess, jobId: string) {
  const job = await findEditableJob(access, jobId);
  if (FINAL_STATUSES.includes(job.status)) throw finishedJob(job.status);
  return job;
}

export async function getJob(access: AccountAccess, jobId: string) {
  const job = await findJob(access, jobId);
  return jobView(job, canEditJob(access, job));
}

/** A page of the jobs the caller may see, newest first. */
export async function listJobs(access: AccountAccess, query: JobListQuery) {
  const filters: Prisma.JobWhereInput = {
    ...(query.status && { status: query.status }),
    ...(query.leadId && { leadId: query.leadId }),
    ...(query.clientId && { clientId: query.clientId }),
  };
  const rows = await db.job.findMany({ ...pageArgs(query, { AND: [visibleTo(access), filters] }), select: summarySelect });
  const page = toPage(rows, query);
  return { data: page.data.map((row) => summaryView(row, access)), nextCursor: page.nextCursor };
}

/**
 * Changes the fields sent. A list replaces the old one. Changing what other fields depend on
 * clears them unless they're sent too: an on-site job has no remote limits, and only external
 * jobs have a link.
 */
/**
 * Changes a job. Closed and expired jobs don't change. One that isn't a draft must stay complete,
 * and the scam check runs again (services/job-rules.ts): it can send a live job back to review.
 */
export async function updateJob(access: AccountAccess, jobId: string, input: UpdateJobInput) {
  const job = await findChangeableJob(access, jobId);
  const { leadId, clientId, categoryId, locationIds, ...fields } = input;
  if (fields.deadline === null && LIVE_STATUSES.includes(job.status)) throw fieldError("deadline", "can't be removed from a live job");

  const workArrangement = fields.workArrangement === undefined ? job.workArrangement : fields.workArrangement;
  if (fields.workArrangement !== undefined && workArrangement !== "remote" && workArrangement !== "hybrid") {
    fields.remoteCountries ??= [];
    fields.remoteTimeZones ??= [];
  }
  const applyMode = fields.applyMode ?? job.applyMode;
  if (fields.applyMode !== undefined && applyMode !== "external" && fields.externalUrl === undefined) fields.externalUrl = null;

  checkCombined({
    workArrangement,
    remoteCountries: fields.remoteCountries ?? job.remoteCountries,
    remoteTimeZones: fields.remoteTimeZones ?? job.remoteTimeZones,
    applyMode,
    externalUrl: fields.externalUrl === undefined ? job.externalUrl : fields.externalUrl,
    payMin: fields.payMin === undefined ? job.payMin : fields.payMin,
    payMax: fields.payMax === undefined ? job.payMax : fields.payMax,
  });
  const lead = leadId === undefined || leadId === job.leadId ? job.leadId : await chooseLead(access, leadId);
  await checkReferences(access, { clientId, categoryId, locationIds });

  const updated = await db.$transaction(async (tx) => {
    await tx.job.update({
      where: { id: job.id },
      data: {
        ...fields,
        ...(fields.deadline !== undefined && { deadline: dayToDate(fields.deadline) }),
        leadId: lead,
        ...(clientId !== undefined && { clientId }),
        ...(categoryId !== undefined && { categoryId }),
        ...(locationIds && { locations: { deleteMany: {}, create: locationIds.map((locationId) => ({ locationId })) } }),
      },
    });
    await recheckAfterEdit(tx, job.id, job.categoryId);
    return tx.job.findUniqueOrThrow({ where: { id: job.id }, include: jobInclude });
  });
  return jobView(updated, canEditJob(access, updated));
}

/** Deletes a draft. Published jobs are closed instead (milestone 19), so their history stays. */
export async function deleteJob(access: AccountAccess, jobId: string) {
  const job = await findEditableJob(access, jobId);
  const notDraft = new HttpError(409, "Only drafts can be deleted: close a published job instead");
  if (job.status !== "draft") throw notDraft;
  const { count } = await db.job.deleteMany({ where: { id: job.id, status: "draft" } });
  if (count === 0) throw notDraft;
}

/**
 * Passes every job one member leads to another, who must be able to lead jobs (the database
 * checks). For a transaction, before the member leaves, is removed or becomes a team member:
 * the database refuses those while they lead jobs.
 */
export function passJobs(fromMembershipId: string, toMembershipId: string) {
  // Nothing to pass when they're the same member, such as a role change that keeps them a lead.
  return db.job.updateMany({ where: { leadId: fromMembershipId, NOT: { leadId: toMembershipId } }, data: { leadId: toMembershipId } });
}
