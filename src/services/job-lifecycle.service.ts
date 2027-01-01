import type { JobStatus } from "../generated/prisma/client.js";
import { db } from "../lib/db.js";
import { HttpError, type ErrorDetail } from "../lib/http.js";
import { scamPhrases } from "../lib/scam-check.js";
import type { AccountAccess } from "../middleware/account.js";
import { dateInLagos } from "../schemas/jobs.schema.js";
import { dayToDate, findEditableJob, getJob } from "./jobs.service.js";

/*
 * A job's life after the draft: publishing (straight to live, or to staff review first),
 * review, pausing, closing and expiry. The status moves only here and in the staff review
 * queue (services/job-review.service.ts).
 */

/** How many jobs an unverified account can have live or waiting for review at once. */
export const UNVERIFIED_LIVE_LIMIT = 5;
/** The deadline a job gets when it goes live without one. */
export const DEFAULT_DEADLINE_DAYS = 30;
export const MIN_DESCRIPTION_TO_PUBLISH = 100;
/** Jobs in this category always go to review: domestic workers are the likeliest targets. */
const ALWAYS_REVIEWED_CATEGORY = "domestic-work";
const LIVE_OR_IN_REVIEW: JobStatus[] = ["published", "paused", "pending_review"];

type EditableJob = Awaited<ReturnType<typeof findEditableJob>>;

const STATUS_WORDS: Record<JobStatus, string> = {
  draft: "a draft",
  pending_review: "waiting for review",
  published: "live",
  paused: "paused",
  closed: "closed",
  expired: "expired",
};
export const statusWords = (status: JobStatus) => STATUS_WORDS[status];

/** What a job still needs before it can be published, one detail per field. */
function missingToPublish(job: EditableJob): ErrorDetail[] {
  const missing: ErrorDetail[] = [];
  const need = (field: string, message = "is required to publish") => missing.push({ field, message });
  if (!job.description) need("description");
  else if (job.description.length < MIN_DESCRIPTION_TO_PUBLISH) need("description", `must be at least ${MIN_DESCRIPTION_TO_PUBLISH} characters to publish`);
  if (!job.categoryId) need("categoryId");
  if (!job.employmentType) need("employmentType");
  if (!job.workArrangement) need("workArrangement");
  if (job.workArrangement !== "remote" && job.locations.length === 0) need("locationIds", "needs at least one location unless the job is remote");
  if (job.applyMode === "external" && !job.externalUrl) need("externalUrl", "is required for jobs people apply for elsewhere");
  if (job.deadline && job.deadline.toISOString().slice(0, 10) < dateInLagos()) need("deadline", "has passed: choose a new one");
  return missing;
}

/** What the scam check finds in a job's text and its screening questions. */
export async function flaggedIn(job: Pick<EditableJob, "id" | "title" | "description" | "responsibilities" | "mustHaves" | "niceToHaves" | "benefits">) {
  const questions = await db.screeningQuestion.findMany({ where: { jobId: job.id }, select: { prompt: true, options: true } });
  return scamPhrases([
    job.title,
    job.description,
    ...job.responsibilities,
    ...job.mustHaves,
    ...job.niceToHaves,
    ...job.benefits,
    ...questions.flatMap((q) => [q.prompt, ...q.options]),
  ]);
}

export type ReviewReason = "unverified" | "individual" | "domestic" | "flagged";

/** Why staff should look at a job before it goes live; none means it goes live at once. */
export function reviewReasons(
  account: { verification: string; kind: string },
  job: { categoryId: string | null },
  flagged: string[],
): ReviewReason[] {
  const reasons: ReviewReason[] = [];
  if (account.verification === "unverified") reasons.push("unverified");
  if (account.kind === "individual") reasons.push("individual");
  if (job.categoryId === ALWAYS_REVIEWED_CATEGORY) reasons.push("domestic");
  if (flagged.length > 0) reasons.push("flagged");
  return reasons;
}

/** The deadline a job going live gets: its own, or one DEFAULT_DEADLINE_DAYS ahead. */
export function deadlineWhenLive(deadline: Date | null, now = new Date()) {
  return deadline ?? dayToDate(dateInLagos(new Date(now.getTime() + DEFAULT_DEADLINE_DAYS * 86_400_000)));
}

/**
 * Publishes a draft: live at once, or to staff review first for unverified accounts,
 * individuals, domestic jobs and anything the scam check flags.
 */
export async function publishJob(access: AccountAccess, jobId: string) {
  const job = await findEditableJob(access, jobId);
  const notDraft = (status: JobStatus) => new HttpError(409, `Only drafts can be published: this job is ${statusWords(status)}`);
  if (job.status !== "draft") throw notDraft(job.status);
  const missing = missingToPublish(job);
  if (missing.length > 0) throw new HttpError(409, "Finish the job before publishing it", { code: "JOB_INCOMPLETE", details: missing });

  const flagged = await flaggedIn(job);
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
    if (count === 0) throw new HttpError(409, "The job changed meanwhile: reload it and try again");
  });
  return getJob(access, jobId);
}

/** Takes a job out of the review queue, back to draft, so the poster can change it. */
export async function withdrawJob(access: AccountAccess, jobId: string) {
  const job = await findEditableJob(access, jobId);
  const notWaiting = (status: JobStatus) => new HttpError(409, `Only jobs waiting for review can be withdrawn: this job is ${statusWords(status)}`);
  if (job.status !== "pending_review") throw notWaiting(job.status);
  const { count } = await db.job.updateMany({ where: { id: job.id, status: "pending_review" }, data: { status: "draft", submittedAt: null } });
  if (count === 0) throw new HttpError(409, "The job changed meanwhile: reload it and try again");
  return getJob(access, jobId);
}
