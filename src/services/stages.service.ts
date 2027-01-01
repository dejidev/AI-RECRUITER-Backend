import { Prisma, type HiringAccount, type JobStage, type JobStatus } from "../generated/prisma/client.js";
import { db } from "../lib/db.js";
import { fieldError, HttpError } from "../lib/http.js";
import { FINAL_STAGE_TYPES, MAX_STAGES } from "../lib/pipeline.js";
import type { AccountAccess } from "../middleware/account.js";
import { ONLY_INTERVIEWS, type AddStageInput, type UpdateStageInput } from "../schemas/stages.schema.js";
import { FINAL_STATUSES, finishedJob } from "./job-rules.js";
import { findChangeableJob, findJob } from "./jobs.service.js";
import { templateStages } from "./pipeline-template.service.js";

/*
 * A job's own stages. A job starts with a copy of its account's pipeline template; changing
 * the template never changes existing jobs. The database checks the whole pipeline at the end
 * of each transaction (migration add_job_stages).
 */

export function stageView(stage: JobStage) {
  return { id: stage.id, name: stage.name, type: stage.type, scheduling: stage.scheduling };
}

/** The stages a new job starts with: the account's template, interviews scheduled at a fixed time. */
export function stagesForNewJob(account: HiringAccount) {
  return templateStages(account).map((stage, position) => ({
    position,
    name: stage.name,
    type: stage.type,
    scheduling: stage.type === "interview" ? ("fixed_time" as const) : null,
  }));
}

export async function listStages(access: AccountAccess, jobId: string) {
  const job = await findJob(access, jobId);
  const stages = await db.jobStage.findMany({ where: { jobId: job.id }, orderBy: { position: "asc" } });
  return { data: stages.map(stageView) };
}

type Tx = Prisma.TransactionClient;

/** The four stages every job has once. They can be renamed, but not moved or deleted. */
const FIXED_TYPES = new Set<string>(["applied", ...FINAL_STAGE_TYPES]);
const isFixed = (stage: JobStage) => FIXED_TYPES.has(stage.type);
const nameTaken = () => fieldError("name", "is used by another stage");

/**
 * Runs one change to a job's stages and answers them afterwards. The job row stays locked
 * until the change is saved, so changes to one job's stages happen one at a time.
 */
async function changeStages(access: AccountAccess, jobId: string, change: (tx: Tx, stages: JobStage[], jobId: string) => Promise<void>) {
  const job = await findChangeableJob(access, jobId);
  try {
    return await db.$transaction(async (tx) => {
      const [locked] = await tx.$queryRaw<{ status: JobStatus }[]>`SELECT "status" FROM "Job" WHERE "id" = ${job.id}::uuid FOR UPDATE`;
      if (!locked) throw new HttpError(404, "Job not found");
      if (FINAL_STATUSES.includes(locked.status)) throw finishedJob(locked.status);
      await change(tx, await stagesIn(tx, job.id), job.id);
      return { data: (await stagesIn(tx, job.id)).map(stageView) };
    });
  } catch (err) {
    // Names are checked first, but the database compares them its own way.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") throw nameTaken();
    throw err;
  }
}

function stagesIn(tx: Tx, jobId: string) {
  return tx.jobStage.findMany({ where: { jobId }, orderBy: { position: "asc" } });
}

function checkName(stages: JobStage[], name: string, except?: string) {
  const key = name.toLowerCase();
  if (stages.some((s) => s.id !== except && s.name.toLowerCase() === key)) throw nameTaken();
}

function stageIn(stages: JobStage[], stageId: string) {
  const stage = stages.find((s) => s.id === stageId);
  if (!stage) throw new HttpError(404, "Stage not found");
  return stage;
}

/** Adds a stage, by default just before hired, rejected and withdrawn. */
export function addStage(access: AccountAccess, jobId: string, input: AddStageInput) {
  return changeStages(access, jobId, async (tx, stages, id) => {
    if (stages.length >= MAX_STAGES) throw new HttpError(409, `A job has at most ${MAX_STAGES} stages: delete one first`);
    checkName(stages, input.name);
    const last = stages.length - FINAL_STAGE_TYPES.length;
    const position = input.position ?? last;
    if (position > last) throw fieldError("position", `must be from 1 to ${last}, before hired, rejected and withdrawn`);
    await tx.jobStage.updateMany({ where: { jobId: id, position: { gte: position } }, data: { position: { increment: 1 } } });
    await tx.jobStage.create({
      data: {
        jobId: id,
        position,
        name: input.name,
        type: input.type,
        scheduling: input.type === "interview" ? (input.scheduling ?? "fixed_time") : null,
      },
    });
  });
}

/** Renames a stage or changes how an interview stage is scheduled. */
export function updateStage(access: AccountAccess, jobId: string, stageId: string, input: UpdateStageInput) {
  return changeStages(access, jobId, async (tx, stages) => {
    const stage = stageIn(stages, stageId);
    if (input.scheduling !== undefined && stage.type !== "interview") throw fieldError("scheduling", ONLY_INTERVIEWS);
    if (input.name !== undefined) checkName(stages, input.name, stage.id);
    await tx.jobStage.update({ where: { id: stage.id }, data: { name: input.name, scheduling: input.scheduling } });
  });
}

/** Puts the stages in a new order. The four fixed stages stay where they are. */
export function reorderStages(access: AccountAccess, jobId: string, stageIds: string[]) {
  return changeStages(access, jobId, async (tx, stages, id) => {
    const known = new Set(stages.map((s) => s.id));
    if (stageIds.length !== stages.length || new Set(stageIds).size !== stageIds.length || !stageIds.every((s) => known.has(s))) {
      throw fieldError("stageIds", "must list every stage of the job, once each");
    }
    if (stages.some((stage) => isFixed(stage) && stageIds[stage.position] !== stage.id)) {
      throw fieldError("stageIds", "must keep applied first and hired, rejected and withdrawn where they are");
    }
    // One statement: positions are only checked when the transaction ends.
    await tx.$executeRaw`
      UPDATE "JobStage" AS s SET "position" = o.n - 1, "updatedAt" = CURRENT_TIMESTAMP
      FROM unnest(${stageIds}::uuid[]) WITH ORDINALITY AS o(id, n)
      WHERE s."id" = o.id AND s."jobId" = ${id}::uuid AND s."position" <> o.n - 1`;
  });
}

/** Deletes a stage the job added. The stages after it move up. */
export async function deleteStage(access: AccountAccess, jobId: string, stageId: string) {
  await changeStages(access, jobId, async (tx, stages, id) => {
    const stage = stageIn(stages, stageId);
    if (isFixed(stage)) throw new HttpError(409, "The applied, hired, rejected and withdrawn stages can't be deleted: rename them instead");
    await tx.jobStage.delete({ where: { id: stage.id } });
    await tx.jobStage.updateMany({ where: { jobId: id, position: { gt: stage.position } }, data: { position: { decrement: 1 } } });
  });
}
