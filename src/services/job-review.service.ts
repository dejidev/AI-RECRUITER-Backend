import { db } from "../lib/db.js";
import { HttpError } from "../lib/http.js";
import { dateInLagos } from "../schemas/jobs.schema.js";
import type { Actor } from "./admin-users.service.js";
import { auditData } from "./audit.service.js";
import { deadlineWhenLive, reviewReasons, statusWords } from "./job-lifecycle.service.js";
import { jobInclude, jobView, type JobRow } from "./jobs.service.js";
import { questionView } from "./questions.service.js";

/*
 * The staff review queue: jobs waiting for a look before they go live (services/
 * job-lifecycle.service.ts decides which). Staff with jobs.moderate approve them, or send them
 * back to draft with a note the poster sees. Each decision goes in the audit log. Emailing the
 * poster comes in milestone 37.
 */

const posterSelect = { id: true, name: true, kind: true, verification: true, status: true } as const;
type Poster = { id: string; name: string; kind: "company" | "agency" | "individual"; verification: "unverified" | "domain" | "admin"; status: "active" | "suspended" | "blocked" | "closed" };

export async function listReviewQueue(limit: number) {
  const where = { status: "pending_review" as const };
  const [rows, total] = await Promise.all([
    db.job.findMany({
      where,
      orderBy: [{ submittedAt: "asc" }, { id: "asc" }],
      take: limit,
      select: {
        id: true,
        title: true,
        categoryId: true,
        submittedAt: true,
        flaggedPhrases: true,
        category: { select: { id: true, name: true } },
        lead: { select: { id: true, user: { select: { name: true } } } },
        account: { select: posterSelect },
      },
    }),
    db.job.count({ where }),
  ]);
  return {
    data: rows.map((row) => ({
      id: row.id,
      title: row.title,
      account: row.account,
      lead: { memberId: row.lead.id, name: row.lead.user.name },
      category: row.category,
      submittedAt: row.submittedAt!.toISOString(),
      flaggedPhrases: row.flaggedPhrases,
      reasons: reviewReasons(row.account, row, row.flaggedPhrases),
    })),
    total,
  };
}

const adminInclude = { ...jobInclude, account: { select: posterSelect }, questions: { orderBy: { position: "asc" as const } } };

function adminJobView(job: JobRow & { account: Poster; questions: Parameters<typeof questionView>[0][] }) {
  return {
    ...jobView(job, false),
    account: job.account,
    submittedAt: job.submittedAt?.toISOString() ?? null,
    flaggedPhrases: job.flaggedPhrases,
    reasons: reviewReasons(job.account, job, job.flaggedPhrases),
    questions: job.questions.map(questionView),
  };
}

/** Any job, as staff see it. */
export async function getAdminJob(jobId: string) {
  const job = await db.job.findUnique({ where: { id: jobId }, include: adminInclude });
  if (!job) throw new HttpError(404, "There is no job with this id");
  return adminJobView(job);
}

async function waitingJob(jobId: string, doing: string) {
  const job = await db.job.findUnique({ where: { id: jobId }, include: { account: { select: { status: true } } } });
  if (!job) throw new HttpError(404, "There is no job with this id");
  if (job.status !== "pending_review") throw new HttpError(409, `Only jobs waiting for review can be ${doing}: this job is ${statusWords(job.status)}`);
  return job;
}

const changedMeanwhile = () => new HttpError(409, "The job changed meanwhile: reload it");

/** Puts a job waiting for review live. */
export async function approveJob(actor: Actor, jobId: string) {
  const job = await waitingJob(jobId, "approved");
  if (job.account.status !== "active") throw new HttpError(409, `The job's hiring account is ${job.account.status}: it can't post jobs`);
  if (job.deadline && job.deadline.toISOString().slice(0, 10) < dateInLagos()) {
    throw new HttpError(409, "The job's deadline has passed: send it back, so the poster can choose another");
  }
  const now = new Date();
  await db.$transaction(async (tx) => {
    const { count } = await tx.job.updateMany({
      where: { id: jobId, status: "pending_review" },
      data: { status: "published", submittedAt: null, publishedAt: job.publishedAt ?? now, deadline: deadlineWhenLive(job.deadline, now) },
    });
    if (count === 0) throw changedMeanwhile();
    await tx.auditLog.create({
      data: auditData({ actorId: actor.userId, action: "jobs.approve", target: { type: "job", id: jobId }, ipAddress: actor.ipAddress }),
    });
  });
  return getAdminJob(jobId);
}

/** Sends a job waiting for review back to draft, with a note the poster sees on it. */
export async function rejectJob(actor: Actor, jobId: string, reason: string) {
  await waitingJob(jobId, "sent back");
  await db.$transaction(async (tx) => {
    const { count } = await tx.job.updateMany({
      where: { id: jobId, status: "pending_review" },
      data: { status: "draft", submittedAt: null, reviewNote: reason },
    });
    if (count === 0) throw changedMeanwhile();
    await tx.auditLog.create({
      data: auditData({ actorId: actor.userId, action: "jobs.reject", target: { type: "job", id: jobId }, reason, ipAddress: actor.ipAddress }),
    });
  });
  return getAdminJob(jobId);
}
