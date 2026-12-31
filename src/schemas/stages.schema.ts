import { z } from "zod";
import { STAGE_TYPES } from "../lib/pipeline.js";
import { id } from "./common.schema.js";
import { jobParams } from "./jobs.schema.js";

/*
 * A job's own stages: a copy of the account's pipeline template, then changed as the job needs.
 */

export const INTERVIEW_SCHEDULING = ["fixed_time", "pick_slot"] as const;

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
