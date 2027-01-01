import { Prisma, type ScreeningQuestion } from "../generated/prisma/client.js";
import { db } from "../lib/db.js";
import { fieldError, HttpError } from "../lib/http.js";
import type { AccountAccess } from "../middleware/account.js";
import type { QuestionInput } from "../schemas/questions.schema.js";
import { recheckAfterEdit } from "./job-rules.js";
import { findChangeableJob, findJob } from "./jobs.service.js";

/*
 * A job's screening questions. The list is replaced as a whole; questions sent with an id keep
 * it, so answers given later stay attached.
 */

export function questionView(q: ScreeningQuestion) {
  return { id: q.id, prompt: q.prompt, type: q.type, required: q.required, options: q.options, acceptedAnswers: q.acceptedAnswers };
}

const ordered = { orderBy: { position: "asc" as const } };

export async function listQuestions(access: AccountAccess, jobId: string) {
  const job = await findJob(access, jobId);
  const questions = await db.screeningQuestion.findMany({ where: { jobId: job.id }, ...ordered });
  return { data: questions.map(questionView) };
}

/**
 * Replaces the job's questions with these, in this order. The job row stays locked until the
 * change is saved, as with stages. Closed and expired jobs' questions don't change.
 */
export async function setQuestions(access: AccountAccess, jobId: string, questions: QuestionInput[]) {
  const job = await findChangeableJob(access, jobId);
  try {
    return await save(job.id, job.categoryId, questions);
  } catch (err) {
    // Prompts are checked first, but the database compares them its own way.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") throw fieldError("questions", "two questions ask the same thing");
    throw err;
  }
}

function save(jobId: string, categoryId: string | null, questions: QuestionInput[]) {
  return db.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "Job" WHERE "id" = ${jobId}::uuid FOR UPDATE`;
    if (locked.length === 0) throw new HttpError(404, "Job not found");
    const current = new Map((await tx.screeningQuestion.findMany({ where: { jobId } })).map((q) => [q.id, q]));

    questions.forEach((q, i) => {
      if (q.id === undefined) return;
      const kept = current.get(q.id);
      if (!kept) throw fieldError(`questions.${i}.id`, "isn't one of this job's questions");
      if (kept.type !== q.type) throw fieldError(`questions.${i}.type`, "can't change: send the question without an id to replace it");
    });

    const keptIds = questions.flatMap((q) => (q.id === undefined ? [] : [q.id]));
    await tx.screeningQuestion.deleteMany({ where: { jobId, id: { notIn: keptIds } } });
    // A kept question may take a prompt another question had: clear the kept ones' prompts
    // first, so the unique index never sees one prompt twice.
    if (keptIds.length > 0) {
      await tx.$executeRaw`UPDATE "ScreeningQuestion" SET "prompt" = "id"::text WHERE "id" = ANY(${keptIds}::uuid[])`;
    }
    const placed = questions.map((q, position) => ({ ...q, position }));
    for (const { id, ...fields } of placed) {
      if (id !== undefined) await tx.screeningQuestion.update({ where: { id }, data: fields });
    }
    const added = placed.flatMap(({ id, ...fields }) => (id === undefined ? [{ ...fields, jobId }] : []));
    if (added.length > 0) await tx.screeningQuestion.createMany({ data: added });
    // Questions count for the scam check, and it can send a live job back to review.
    await recheckAfterEdit(tx, jobId, categoryId);
    return { data: (await tx.screeningQuestion.findMany({ where: { jobId }, ...ordered })).map(questionView) };
  });
}
