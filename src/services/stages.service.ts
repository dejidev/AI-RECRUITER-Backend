import type { HiringAccount, JobStage } from "../generated/prisma/client.js";
import { db } from "../lib/db.js";
import type { AccountAccess } from "../middleware/account.js";
import { findJob } from "./jobs.service.js";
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
