import type { RequestHandler } from "express";
import { env } from "../env.js";
import type { Job } from "../generated/prisma/client.js";
import { db } from "../lib/db.js";
import { HttpError, ok } from "../lib/http.js";
import { currentUserId } from "../middleware/auth.js";
import { jobSchema } from "../schemas/jobs.schema.js";

const applicationLink = (identifier: string) => `${env.FRONTEND_URL}/apply/${identifier}`;

const summary = (job: Job, applicantsCount: number) => ({
  identifier: job.identifier,
  jobTitle: job.jobTitle,
  isActive: job.isActive,
  shortDescription: job.jobDescription.slice(0, 150),
  applicantsCount,
  postedAt: job.createdAt,
});

/** A job that is missing, deleted or owned by someone else is always a 404. */
async function findOwnJob(identifier: string, ownerId: number) {
  const job = await db.job.findFirst({ where: { identifier, ownerId, isDeleted: false } });
  if (!job) throw new HttpError(404, "Job not found");
  return job;
}

export const listJobs: RequestHandler = async (_req, res) => {
  const jobs = await db.job.findMany({
    where: { ownerId: currentUserId(res), isDeleted: false },
    include: { _count: { select: { applications: true } } },
    orderBy: { createdAt: "desc" },
  });
  ok(res, { data: jobs.map((j) => summary(j, j._count.applications)), total: jobs.length });
};

export const createJob: RequestHandler = async (req, res) => {
  const input = jobSchema.parse(req.body);
  const job = await db.job.create({ data: { ...input, ownerId: currentUserId(res) } });
  const data = {
    jobId: job.identifier,
    jobTitle: job.jobTitle,
    applicationLink: applicationLink(job.identifier),
  };
  ok(res, { message: "Job created", data }, 201);
};

export const getJob: RequestHandler<{ id: string }> = async (req, res) => {
  const { ownerId: _, ...job } = await findOwnJob(req.params.id, currentUserId(res));
  const applicants = await db.application.findMany({
    where: { jobId: job.id },
    select: { identifier: true, candidateName: true, candidateEmail: true },
    orderBy: { appliedAt: "desc" },
  });
  ok(res, {
    data: {
      ...job,
      deadline: job.deadline.toISOString().slice(0, 10),
      applicationLink: applicationLink(job.identifier),
      applicants: applicants.map((a) => ({
        CandidateId: a.identifier,
        name: a.candidateName,
        email: a.candidateEmail,
      })),
    },
  });
};

export const updateJob: RequestHandler<{ id: string }> = async (req, res) => {
  const input = jobSchema.parse(req.body);
  const { id } = await findOwnJob(req.params.id, currentUserId(res));
  const job = await db.job.update({
    where: { id },
    data: input,
    include: { _count: { select: { applications: true } } },
  });
  ok(res, { message: "Job updated", data: summary(job, job._count.applications) });
};

// Soft delete: the job and its applications disappear from the API but stay in the database.
export const deleteJob: RequestHandler<{ id: string }> = async (req, res) => {
  const { id } = await findOwnJob(req.params.id, currentUserId(res));
  await db.job.update({ where: { id }, data: { isDeleted: true, isActive: false } });
  ok(res, { message: "Job deleted" });
};
