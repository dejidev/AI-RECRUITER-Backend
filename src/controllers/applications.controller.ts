import type { RequestHandler } from "express";
import { Prisma } from "../generated/prisma/client.js";
import { db } from "../lib/db.js";
import { HttpError, ok } from "../lib/http.js";
import { currentUserId } from "../middleware/auth.js";
import { idParam, updateSchema } from "../schemas/applications.schema.js";
import { parseResume } from "../services/resume.service.js";

// ---- Public: candidates apply without an account ----

/** Runs before the upload, so a file is never accepted for a closed or missing job. */
export const checkJobIsOpen: RequestHandler<{ identifier: string }> = async (req, res, next) => {
  const job = await db.job.findFirst({
    where: { identifier: String(req.params.identifier), isDeleted: false },
  });
  if (!job) throw new HttpError(404, "Job not found");
  // The deadline day itself still counts (UTC).
  const closesAt = job.deadline.getTime() + 24 * 60 * 60 * 1000;
  if (!job.isActive || Date.now() >= closesAt) {
    throw new HttpError(410, "This job is no longer accepting applications");
  }
  res.locals.jobId = job.id;
  next();
};

export const apply: RequestHandler<{ identifier: string }> = async (req, res) => {
  if (!req.file) throw new HttpError(400, "Please attach a resume");
  const resume = await parseResume(req.file.buffer);
  try {
    await db.application.create({
      data: {
        jobId: res.locals.jobId,
        candidateName: resume.name,
        candidateEmail: resume.email,
        candidatePhone: resume.phone,
        resumeText: resume.text,
        resumeFileName: req.file.originalname.slice(0, 255),
        resumeMimeType: resume.mimeType,
        resumeFile: new Uint8Array(req.file.buffer),
      },
    });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      throw new HttpError(409, "You have already applied for this job");
    }
    throw err;
  }
  // Nothing about the candidate is echoed back on a public route.
  ok(res, { message: "Application received" }, 201);
};

// ---- Recruiters only, limited to applications for their own jobs ----

const ownedBy = (ownerId: number) => ({ job: { ownerId, isDeleted: false } });

export const listApplications: RequestHandler = async (_req, res) => {
  const applications = await db.application.findMany({
    where: ownedBy(currentUserId(res)),
    omit: { resumeFile: true },
    include: { job: true },
    orderBy: { appliedAt: "desc" },
  });
  ok(res, {
    data: applications.map((a) => ({
      id: a.id,
      status: a.status,
      notes: a.notes,
      appliedAt: a.appliedAt,
      updatedAt: a.updatedAt,
      job: { id: a.job.id, identifier: a.job.identifier, jobTitle: a.job.jobTitle },
      candidate: {
        id: a.id,
        identifier: a.identifier,
        name: a.candidateName,
        email: a.candidateEmail ?? "",
        contactInfo: { email: a.candidateEmail ?? "", phone: a.candidatePhone },
        resumeText: a.resumeText,
        // To be filled in by AI resume parsing
        summary: "",
        skills: [],
        workExperience: [],
        education: [],
        languages: [],
        certifications: [],
      },
    })),
    total: applications.length,
  });
};

export const updateApplication: RequestHandler<{ id: string }> = async (req, res) => {
  const id = idParam.parse(req.params.id);
  const data = updateSchema.parse(req.body);
  const { count } = await db.application.updateMany({
    where: { id, ...ownedBy(currentUserId(res)) },
    data,
  });
  if (count === 0) throw new HttpError(404, "Application not found");
  ok(res, { message: "Application updated" });
};

export const downloadResume: RequestHandler<{ id: string }> = async (req, res) => {
  const id = idParam.parse(req.params.id);
  const application = await db.application.findFirst({
    where: { id, ...ownedBy(currentUserId(res)) },
    select: { resumeFile: true, resumeFileName: true, resumeMimeType: true },
  });
  if (!application) throw new HttpError(404, "Application not found");
  res.attachment(application.resumeFileName);
  res.type(application.resumeMimeType).send(Buffer.from(application.resumeFile));
};
