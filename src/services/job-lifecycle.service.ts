import type { JobCloseReason, JobStatus } from "../generated/prisma/client.js";
import { db } from "../lib/db.js";
import { HttpError } from "../lib/http.js";
import type { AccountAccess } from "../middleware/account.js";
import { dateInLagos } from "../schemas/jobs.schema.js";
import { findEditableJob, getJob, jobInclude, jobView } from "./jobs.service.js";
import {
  changedMeanwhile,
  dayToDate,
  deadlineWhenLive,
  flaggedIn,
  incomplete,
  LIVE_STATUSES,
  missingToPublish,
  reviewReasons,
  statusWords,
} from "./job-rules.js";

/*
 * A job's life after the draft: publishing (straight to live, or to staff review first),
 * withdrawing from review, pausing, resuming and closing. The status moves only here, in the
 * staff review queue (job-review.service.ts), and when an edit sends a live job back to review
 * (job-rules.ts). Also duplicating a job, and expiry, which the worker runs every hour.
 */

/** How many jobs an unverified account can have live or waiting for review at once. */
export const UNVERIFIED_LIVE_LIMIT = 5;
const LIVE_OR_IN_REVIEW: JobStatus[] = [...LIVE_STATUSES, "pending_review"];

/** Moves a job on, if it's still where the caller found it. */
async function move(jobId: string, from: JobStatus[], data: Parameters<typeof db.job.updateMany>[0]["data"]) {
  const { count } = await db.job.updateMany({ where: { id: jobId, status: { in: from } }, data });
  if (count === 0) throw changedMeanwhile();
}

/**
 * Publishes a draft: live at once, or to staff review first for unverified accounts,
 * individuals, domestic jobs and anything the scam check flags.
 */
export async function publishJob(access: AccountAccess, jobId: string) {
  const job = await findEditableJob(access, jobId);
  if (job.status !== "draft") throw new HttpError(409, `Only drafts can be published: this job is ${statusWords(job.status)}`);
  const missing = missingToPublish(job);
  if (missing.length > 0) throw incomplete("Finish the job before publishing it", missing);

  const flagged = await flaggedIn(db, job);
  const review = reviewReasons(access.account, job, flagged).length > 0;
  const now = new Date();
  await db.$transaction(async (tx) => {
    if (access.account.verification === "unverified") {
      // One publish at a time per account, so two can't both slip under the limit.
      await tx.$queryRaw`SELECT 1 FROM "HiringAccount" WHERE "id" = ${access.account.id}::uuid FOR UPDATE`;
      const live = await tx.job.count({ where: { accountId: access.account.id, status: { in: LIVE_OR_IN_REVIEW } } });
      if (live >= UNVERIFIED_LIVE_LIMIT) {
        throw new HttpError(
          409,
          `An unverified account can have ${UNVERIFIED_LIVE_LIMIT} jobs live or waiting for review at once: close one, or verify the account`,
        );
      }
    }
    const { count } = await tx.job.updateMany({
      where: { id: job.id, status: "draft" },
      data: review
        ? { status: "pending_review", submittedAt: now, reviewNote: null, flaggedPhrases: flagged }
        : { status: "published", publishedAt: job.publishedAt ?? now, deadline: deadlineWhenLive(job.deadline, now), reviewNote: null, flaggedPhrases: flagged },
    });
    if (count === 0) throw changedMeanwhile();
  });
  return getJob(access, jobId);
}

/** Takes a job out of the review queue, back to draft, so the poster can change it. */
export async function withdrawJob(access: AccountAccess, jobId: string) {
  const job = await findEditableJob(access, jobId);
  if (job.status !== "pending_review") throw new HttpError(409, `Only jobs waiting for review can be withdrawn: this job is ${statusWords(job.status)}`);
  await move(job.id, ["pending_review"], { status: "draft", submittedAt: null });
  return getJob(access, jobId);
}

/** Takes a live job off the job board for now. It keeps its deadline, and can still expire. */
export async function pauseJob(access: AccountAccess, jobId: string) {
  const job = await findEditableJob(access, jobId);
  if (job.status !== "published") throw new HttpError(409, `Only live jobs can be paused: this job is ${statusWords(job.status)}`);
  await move(job.id, ["published"], { status: "paused" });
  return getJob(access, jobId);
}

/** Puts a paused job back on the job board. */
export async function resumeJob(access: AccountAccess, jobId: string) {
  const job = await findEditableJob(access, jobId);
  if (job.status !== "paused") throw new HttpError(409, `Only paused jobs can be resumed: this job is ${statusWords(job.status)}`);
  const missing = missingToPublish(job);
  if (missing.length > 0) throw incomplete("Fix the job before resuming it", missing);
  await move(job.id, ["paused"], { status: "published" });
  return getJob(access, jobId);
}

const INSTEAD_OF_CLOSING: Partial<Record<JobStatus, string>> = {
  draft: ": delete it instead",
  pending_review: ": withdraw it from review instead",
};

/** Closes a live or paused job for good: it was filled, or it won't be. */
export async function closeJob(access: AccountAccess, jobId: string, reason: JobCloseReason) {
  const job = await findEditableJob(access, jobId);
  if (!LIVE_STATUSES.includes(job.status)) {
    throw new HttpError(409, `Only live and paused jobs can be closed: this job is ${statusWords(job.status)}${INSTEAD_OF_CLOSING[job.status] ?? ""}`);
  }
  await move(job.id, LIVE_STATUSES, { status: "closed", closedAt: new Date(), closeReason: reason });
  return getJob(access, jobId);
}

/** What a duplicate copies from the job itself: everything but its status, dates and history. */
const COPIED = {
  leadId: true,
  clientId: true,
  title: true,
  categoryId: true,
  employmentType: true,
  workArrangement: true,
  remoteCountries: true,
  remoteTimeZones: true,
  seniority: true,
  minYearsExperience: true,
  description: true,
  responsibilities: true,
  mustHaves: true,
  niceToHaves: true,
  skills: true,
  educationLevel: true,
  certifications: true,
  languages: true,
  payMin: true,
  payMax: true,
  currency: true,
  payPeriod: true,
  showPay: true,
  benefits: true,
  openings: true,
  coverLetter: true,
  profileInsteadOfCv: true,
  visaSponsorship: true,
  relocationSupport: true,
  applyMode: true,
  externalUrl: true,
  locations: { select: { locationId: true } },
  stages: { select: { position: true, name: true, type: true, scheduling: true } },
  questions: { select: { position: true, prompt: true, type: true, required: true, options: true, acceptedAnswers: true } },
  team: { select: { membershipId: true } },
} as const;

/**
 * Copies a job, whatever its status, into a new draft: its fields, locations, stages,
 * questions and team, with the same lead and no deadline. How closed and expired jobs are
 * posted again.
 */
export async function duplicateJob(access: AccountAccess, jobId: string) {
  const source = await findEditableJob(access, jobId);
  const { locations, stages, questions, team, ...fields } = await db.job.findUniqueOrThrow({ where: { id: source.id }, select: COPIED });
  const copy = await db.job.create({
    data: {
      ...fields,
      accountId: access.account.id,
      locations: { create: locations },
      stages: { create: stages },
      questions: { create: questions },
      team: { create: team },
    },
    include: jobInclude,
  });
  return jobView(copy, true);
}

/**
 * Expires live and paused jobs whose deadline day has ended in Lagos: a deadline is the last
 * day to apply. The worker runs this every hour (queue/jobs.ts).
 */
export async function expireJobs(now = new Date()) {
  const { count } = await db.job.updateMany({
    where: { status: { in: LIVE_STATUSES }, deadline: { lt: dayToDate(dateInLagos(now))! } },
    data: { status: "expired", closedAt: now },
  });
  return { expired: count };
}
