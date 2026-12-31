import { z } from "zod";
import { id } from "./common.schema.js";

/*
 * A job's team: members who work on it without leading it. They see the job but don't edit it.
 */

export const MAX_JOB_TEAM = 50;

export const jobTeamMemberBody = z
  .strictObject({
    memberId: id.meta({ description: "A membership id, as in the account's member list." }),
    name: z.string(),
    role: z.enum(["team_member", "lead_hiring_manager"]),
  })
  .meta({ id: "JobTeamMember" });

export const jobTeamBody = z
  .strictObject({ data: z.array(jobTeamMemberBody).meta({ description: "By name." }) })
  .meta({ id: "JobTeam" });

export const setJobTeamBody = z
  .strictObject({
    memberIds: z
      .array(id)
      .max(MAX_JOB_TEAM, `must have at most ${MAX_JOB_TEAM} members`)
      .superRefine((ids, ctx) => {
        const seen = new Set<string>();
        ids.forEach((memberId, i) => {
          if (seen.has(memberId)) ctx.addIssue({ code: "custom", path: [i], message: "is sent twice" });
          seen.add(memberId);
        });
      })
      .meta({
        description: `Everyone who should be on the team, at most ${MAX_JOB_TEAM}: team members and lead hiring managers in the account, but not the job's lead. The owner and admins see every job already. \`[]\` empties the team.`,
      }),
  })
  .meta({ id: "SetJobTeam", description: "Replaces the job's team." });
