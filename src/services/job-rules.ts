import type { JobStatus, Prisma } from "../generated/prisma/client.js";
import type { db } from "../lib/db.js";
import { HttpError, type ErrorDetail } from "../lib/http.js";
import { scamPhrases } from "../lib/scam-check.js";
import { dateInLagos } from "../schemas/jobs.schema.js";

/*
 * The rules a job keeps once it leaves draft: what publishing needs, who goes to staff review,
 * the scam check, and what an edit to a job that isn't a draft must keep. Publishing
 * (job-lifecycle.service.ts), staff review (job-review.service.ts) and edits (the jobs,
 * questions and stages services) all use them.
 */

type Client = Prisma.TransactionClient | typeof db;

/** The deadline a job gets when it goes live without one. */
export const DEFAULT_DEADLINE_DAYS = 30;
export const MIN_DESCRIPTION_TO_PUBLISH = 100;
/** Jobs in this category always go to review: domestic workers are the likeliest targets. */
const ALWAYS_REVIEWED_CATEGORY = "domestic-work";
/** Live jobs: on the job board (published) or taken off it for now (paused). */
export const LIVE_STATUSES: JobStatus[] = ["published", "paused"];
/** Finished jobs: nothing about them changes. Duplicate one to post it again. */
export const FINAL_STATUSES: JobStatus[] = ["closed", "expired"];

const STATUS_WORDS: Record<JobStatus, string> = {
  draft: "a draft",
  pending_review: "waiting for review",
  published: "live",
  paused: "paused",
  closed: "closed",
  expired: "expired",
};
export const statusWords = (status: JobStatus) => STATUS_WORDS[status];

export const finishedJob = (status: JobStatus) =>
  new HttpError(409, `Closed and expired jobs don't change: this job is ${statusWords(status)}. Duplicate it to post it again`);
export const changedMeanwhile = () => new HttpError(409, "The job changed meanwhile: reload it and try again");

/** A YYYY-MM-DD day as the Date Prisma stores in a date column. */
export function dayToDate(day: string | null) {
  return day === null ? null : new Date(`${day}T00:00:00Z`);
}

/** The deadline a job going live gets: its own, or one DEFAULT_DEADLINE_DAYS ahead. */
export function deadlineWhenLive(deadline: Date | null, now = new Date()) {
  return deadline ?? dayToDate(dateInLagos(new Date(now.getTime() + DEFAULT_DEADLINE_DAYS * 86_400_000)));
}

type Publishable = {
  description: string | null;
  categoryId: string | null;
  employmentType: string | null;
  workArrangement: string | null;
  locations: unknown[];
  applyMode: string;
  externalUrl: string | null;
  deadline: Date | null;
};

/** What a job still needs before it can be published (or stay live), one detail per field. */
export function missingToPublish(job: Publishable): ErrorDetail[] {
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

export const incomplete = (message: string, missing: ErrorDetail[]) => new HttpError(409, message, { code: "JOB_INCOMPLETE", details: missing });

type Checked = { id: string; title: string; description: string | null; responsibilities: string[]; mustHaves: string[]; niceToHaves: string[]; benefits: string[] };

/** What the scam check finds in a job's text and its screening questions. */
export async function flaggedIn(client: Client, job: Checked) {
  const questions = await client.screeningQuestion.findMany({ where: { jobId: job.id }, select: { prompt: true, options: true } });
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
export function reviewReasons(account: { verification: string; kind: string }, job: { categoryId: string | null }, flagged: string[]): ReviewReason[] {
  const reasons: ReviewReason[] = [];
  if (account.verification === "unverified") reasons.push("unverified");
  if (account.kind === "individual") reasons.push("individual");
  if (job.categoryId === ALWAYS_REVIEWED_CATEGORY) reasons.push("domestic");
  if (flagged.length > 0) reasons.push("flagged");
  return reasons;
}

/**
 * Runs inside an edit's transaction, after the edit. A job that isn't a draft must stay complete
 * (throwing undoes the edit), and the scam check runs again. A live job goes back to staff
 * review if the check matches something new, or it has just moved into a category staff always
 * review; otherwise the matches are just kept up to date for staff.
 */
export async function recheckAfterEdit(tx: Prisma.TransactionClient, jobId: string, categoryBefore: string | null) {
  const job = await tx.job.findUniqueOrThrow({ where: { id: jobId }, include: { locations: true } });
  if (FINAL_STATUSES.includes(job.status)) throw finishedJob(job.status);
  if (job.status === "draft") return;
  const missing = missingToPublish(job);
  if (missing.length > 0) throw incomplete(`A job that is ${statusWords(job.status)} must stay complete`, missing);

  const flagged = await flaggedIn(tx, job);
  const newMatch = flagged.some((phrase) => !job.flaggedPhrases.includes(phrase));
  const nowReviewed = job.categoryId === ALWAYS_REVIEWED_CATEGORY && categoryBefore !== ALWAYS_REVIEWED_CATEGORY;
  if (LIVE_STATUSES.includes(job.status) && (newMatch || nowReviewed)) {
    await tx.job.update({ where: { id: jobId }, data: { status: "pending_review", submittedAt: new Date(), flaggedPhrases: flagged } });
  } else if (flagged.join("\n") !== job.flaggedPhrases.join("\n")) {
    await tx.job.update({ where: { id: jobId }, data: { flaggedPhrases: flagged } });
  }
}
