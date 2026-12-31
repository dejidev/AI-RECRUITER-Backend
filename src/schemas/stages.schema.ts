import { z } from "zod";
import { MAX_STAGES, STAGE_TYPES } from "../lib/pipeline.js";
import { id } from "./common.schema.js";
import { jobParams } from "./jobs.schema.js";

/*
 * A job's own stages: a copy of the account's pipeline template, then changed as the job needs.
 */

export const INTERVIEW_SCHEDULING = ["fixed_time", "pick_slot"] as const;

/** Every type but the four each job has once: applied, hired, rejected and withdrawn. */
export const ADDABLE_STAGE_TYPES = ["screening", "shortlisted", "assessment", "interview", "offer", "other"] as const;

const stageName = z.string().trim().min(1, "is required").max(40, "must be 40 characters or fewer");
const scheduling = z.enum(INTERVIEW_SCHEDULING);
const onlyInterviews = "only interview stages are scheduled";

export const stageParams = jobParams.extend({ stageId: id });

export const jobStageBody = z
  .strictObject({
    id,
    name: z.string(),
    type: z.enum(STAGE_TYPES).meta({
      description: "What the stage is, whatever its name: it decides what job seekers see and how reports count it. Never changes.",
    }),
    scheduling: z.enum(INTERVIEW_SCHEDULING).nullable().meta({
      description: "For interview stages: `fixed_time` (the recruiter sets the time) or `pick_slot` (the candidate picks one of the times offered). `null` for other stages.",
    }),
  })
  .meta({ id: "JobStage" });

export const jobStageListBody = z
  .strictObject({
    data: z.array(jobStageBody).meta({
      description: "In order: the `applied` stage first; `hired`, `rejected` and `withdrawn` last.",
    }),
  })
  .meta({ id: "JobStageList" });

export const addStageBody = z
  .strictObject({
    name: stageName.meta({ description: "Unique within the job, in any case." }),
    type: z.enum(ADDABLE_STAGE_TYPES).meta({
      description: "Any type but the four every job has once (`applied`, `hired`, `rejected` and `withdrawn`). Never changes.",
    }),
    scheduling: scheduling.optional().meta({ description: "For interview stages only: `fixed_time` unless sent." }),
    position: z
      .int()
      .min(1, "must come after the applied stage")
      .optional()
      .meta({
        description:
          "Where the stage goes, counting from 0: from 1 (straight after `applied`) to just before `hired`, `rejected` and `withdrawn`, which is where it goes unless sent. The stages after it move along.",
      }),
  })
  .superRefine((body, ctx) => {
    if (body.scheduling !== undefined && body.type !== "interview") ctx.addIssue({ code: "custom", path: ["scheduling"], message: onlyInterviews });
  })
  .meta({ id: "AddJobStage" });
export type AddStageInput = z.infer<typeof addStageBody>;

export const updateStageBody = z
  .strictObject({
    name: stageName.optional().meta({ description: "Unique within the job, in any case. Any stage can be renamed, the four fixed ones too." }),
    scheduling: scheduling.optional().meta({ description: "For interview stages only." }),
  })
  .meta({ id: "UpdateJobStage", description: "Only the fields sent change. A stage's type never changes: add a new stage instead." });
export type UpdateStageInput = z.infer<typeof updateStageBody>;

export const reorderStagesBody = z
  .strictObject({
    stageIds: z
      .array(id)
      .max(MAX_STAGES, `must have at most ${MAX_STAGES} stages`)
      .meta({
        description:
          "Every stage of the job, once each, in the new order. The four fixed stages stay where they are: `applied` first, then `hired`, `rejected` and `withdrawn` last in their current order.",
      }),
  })
  .meta({ id: "ReorderJobStages" });

export const ONLY_INTERVIEWS = onlyInterviews;
