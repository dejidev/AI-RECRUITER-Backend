import { Router } from "express";
import { z } from "zod";
import { env } from "../../env.js";
import type { Job } from "../../generated/prisma/client.js";
import { db } from "../../lib/db.js";
import { HttpError, ok } from "../../lib/http.js";
import { currentUserId, requireAuth } from "../../middleware/auth.js";

export const jobsRouter = Router();
jobsRouter.use(requireAuth);

const text = z.string().trim().min(1, "is required").max(20_000);
const short = z.string().trim().min(1, "is required").max(200);
// The edit form sends salaries as strings.
const salary = z.preprocess(
  (v) => (v === "" || v === undefined ? null : typeof v === "string" ? Number(v) : v),
  z.number("must be a number").int("must be a whole number").min(0).max(2_000_000_000).nullable(),
);

const jobSchema = z
  .object({
    jobTitle: short,
    jobDescription: text,
    category: short,
    location: short,
    employmentType: short,
    experienceLevel: short,
    deadline: z.iso.date("must be a date like 2027-01-31").transform((d) => new Date(d)),
    responsibilities: text,
    requirements: text,
    benefits: text,
    salaryMin: salary,
    salaryMax: salary,
    currency: z.string().regex(/^[A-Z]{3}$/, "must be a 3-letter code").optional(),
    isActive: z.boolean().optional(),
  })
  .refine((j) => j.salaryMin === null || j.salaryMax === null || j.salaryMax > j.salaryMin, {
    path: ["salaryMax"],
    message: "must be greater than salaryMin",
  });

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

jobsRouter.get("/", async (_req, res) => {
  const jobs = await db.job.findMany({
    where: { ownerId: currentUserId(res), isDeleted: false },
    include: { _count: { select: { applications: true } } },
    orderBy: { createdAt: "desc" },
  });
  ok(res, { data: jobs.map((j) => summary(j, j._count.applications)), total: jobs.length });
});

jobsRouter.post("/", async (req, res) => {
  const input = jobSchema.parse(req.body);
  const job = await db.job.create({ data: { ...input, ownerId: currentUserId(res) } });
  const data = {
    jobId: job.identifier,
    jobTitle: job.jobTitle,
    applicationLink: applicationLink(job.identifier),
  };
  ok(res, { message: "Job created", data }, 201);
});

jobsRouter.get("/:id", async (req, res) => {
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
});

jobsRouter.put("/:id", async (req, res) => {
  const input = jobSchema.parse(req.body);
  const { id } = await findOwnJob(req.params.id, currentUserId(res));
  const job = await db.job.update({
    where: { id },
    data: input,
    include: { _count: { select: { applications: true } } },
  });
  ok(res, { message: "Job updated", data: summary(job, job._count.applications) });
});

// Soft delete: the job and its applications disappear from the API but stay in the database.
jobsRouter.delete("/:id", async (req, res) => {
  const { id } = await findOwnJob(req.params.id, currentUserId(res));
  await db.job.update({ where: { id }, data: { isDeleted: true, isActive: false } });
  ok(res, { message: "Job deleted" });
});
