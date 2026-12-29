import { z } from "zod";
import { FINAL_STAGE_TYPES, MAX_STAGES, STAGE_TYPES } from "../lib/pipeline.js";

/*
 * The stages new jobs start with.
 */

export const stageBody = z
  .strictObject({
    name: z.string().trim().min(1, "is required").max(40, "must be 40 characters or fewer"),
    type: z.enum(STAGE_TYPES).meta({
      description:
        "What the stage is, whatever its name: it decides what job seekers see (such as \"In review\" or \"Interviewing\") and how analytics count it.",
    }),
  })
  .meta({ id: "PipelineStage" });

const finalTypes = new Set<string>(FINAL_STAGE_TYPES);

export const stagesField = z
  .array(stageBody)
  .min(FINAL_STAGE_TYPES.length + 1, `must have at least ${FINAL_STAGE_TYPES.length + 1} stages`)
  .max(MAX_STAGES, `must have at most ${MAX_STAGES} stages`)
  .superRefine((stages, ctx) => {
    stages.forEach((stage, i) => {
      if (i === 0 ? stage.type !== "applied" : stage.type === "applied") {
        ctx.addIssue({ code: "custom", path: [i, "type"], message: "only the first stage is `applied`, and it must be" });
      }
      const last = i >= stages.length - FINAL_STAGE_TYPES.length;
      if (last !== finalTypes.has(stage.type)) {
        ctx.addIssue({ code: "custom", path: [i, "type"], message: "the last three stages are `hired`, `rejected` and `withdrawn`, and only they" });
      }
    });
    const lastTypes = new Set(stages.slice(-FINAL_STAGE_TYPES.length).map((s) => s.type));
    if (lastTypes.size !== FINAL_STAGE_TYPES.length) {
      ctx.addIssue({ code: "custom", message: "must end with `hired`, `rejected` and `withdrawn`, once each" });
    }
    const seen = new Set<string>();
    stages.forEach((stage, i) => {
      const key = stage.name.toLowerCase();
      if (seen.has(key)) ctx.addIssue({ code: "custom", path: [i, "name"], message: "is used by another stage" });
      seen.add(key);
    });
  });

export const pipelineTemplateBody = z
  .strictObject({
    stages: stagesField.meta({
      description:
        "In order. The first is the one `applied` stage; the last three are `hired`, `rejected` and `withdrawn` in any order; at most 20; names unique in any case.",
    }),
  })
  .meta({ id: "SetPipelineTemplate" });

export const pipelineTemplateResultBody = z
  .strictObject({
    stages: z.array(stageBody),
    isDefault: z.boolean().meta({ description: "`true` while the account uses AI Recruiter's default stages." }),
  })
  .meta({ id: "PipelineTemplate" });
