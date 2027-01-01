import type { JobCloseReason, JobStatus } from "../generated/prisma/client.js";
import { db } from "../lib/db.js";
import { HttpError } from "../lib/http.js";
import type { AccountAccess } from "../middleware/account.js";
import { findEditableJob, getJob } from "./jobs.service.js";
import {
  changedMeanwhile,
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
 * staff review queue (job-review.service.ts), when an edit sends a live job back to review
 * (job-rules.ts), and when the worker expires jobs.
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
