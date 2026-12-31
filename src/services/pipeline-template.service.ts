import { Prisma, type HiringAccount } from "../generated/prisma/client.js";
import { db } from "../lib/db.js";
import { DEFAULT_STAGES, type PipelineStage } from "../lib/pipeline.js";
import type { AccountAccess } from "../middleware/account.js";
import { stagesField } from "../schemas/pipeline-template.schema.js";

/*
 * The stages new jobs start with: each job gets its own copy (services/stages.service.ts). Null
 * in the database means the defaults, so a better default reaches every account that kept it.
 */

function templateView(stored: Prisma.JsonValue | null) {
  return stored === null
    ? { stages: DEFAULT_STAGES.map((s) => ({ ...s })), isDefault: true }
    : { stages: stagesField.parse(stored), isDefault: false };
}

const sameAsDefault = (stages: PipelineStage[]) =>
  stages.length === DEFAULT_STAGES.length && stages.every((s, i) => s.name === DEFAULT_STAGES[i]!.name && s.type === DEFAULT_STAGES[i]!.type);

/** The stages a new job in this account starts with. */
export function templateStages(account: HiringAccount): PipelineStage[] {
  return templateView(account.pipelineTemplate).stages;
}

export function getPipelineTemplate(access: AccountAccess) {
  return templateView(access.account.pipelineTemplate);
}

export async function setPipelineTemplate(access: AccountAccess, stages: PipelineStage[]) {
  const pipelineTemplate = sameAsDefault(stages) ? Prisma.DbNull : stages.map(({ name, type }) => ({ name, type }));
  const account = await db.hiringAccount.update({ where: { id: access.account.id }, data: { pipelineTemplate } });
  return templateView(account.pipelineTemplate);
}

export async function resetPipelineTemplate(access: AccountAccess) {
  await db.hiringAccount.update({ where: { id: access.account.id }, data: { pipelineTemplate: Prisma.DbNull } });
  return templateView(null);
}
