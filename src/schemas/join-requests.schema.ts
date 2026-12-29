import { z } from "zod";
import { pageBody, pageQuery } from "../lib/pagination.js";
import { accountParams } from "./accounts.schema.js";
import { id } from "./common.schema.js";
import { INVITABLE_ROLES } from "./team.schema.js";

/*
 * Asking to join a company or agency, and answering.
 */

export const JOIN_REQUEST_STATUSES = ["pending", "approved", "rejected", "cancelled"] as const;

export const joinRequestParams = accountParams.extend({ requestId: id });
export const myJoinRequestParams = z.object({ requestId: id });

export const askToJoinBody = z
  .strictObject({
    message: z
      .string()
      .trim()
      .max(500, "must be 500 characters or fewer")
      .transform((s) => s || null)
      .nullable()
      .optional()
      .meta({ description: "Who you are and why you're asking, for the owner and admins: up to 500 characters." }),
  })
  .meta({ id: "AskToJoin" });

export const approveJoinRequestBody = z
  .strictObject({
    role: z
      .enum(INVITABLE_ROLES)
      .optional()
      .meta({ description: "A role below your own. Team member if left out." }),
    leadId: id.nullable().optional().meta({
      description: "For a team member: the membership id of the lead hiring manager they'll report to.",
    }),
  })
  .meta({ id: "ApproveJoinRequest" });
export type ApproveJoinRequestInput = z.infer<typeof approveJoinRequestBody>;

const status = z.enum(JOIN_REQUEST_STATUSES).meta({
  description: "`cancelled`: withdrawn, or the person joined another way (an invitation, or their email's domain).",
});
const role = z.enum(INVITABLE_ROLES).nullable().meta({ description: "The role given, once approved." });
const answeredAt = z.iso.datetime().nullable().meta({ description: "When it was approved, rejected or cancelled." });
const message = z.string().nullable();

/** As the owner and admins see it. */
export const joinRequestBody = z
  .strictObject({
    id,
    user: z.strictObject({ id, name: z.string(), email: z.string() }).meta({ description: "Who asked. Their email address is confirmed." }),
    message,
    status,
    role,
    answeredBy: z
      .strictObject({ name: z.string() })
      .nullable()
      .meta({ description: "Who approved or rejected it; `null` while pending, when approved automatically, or for a deleted user." }),
    answeredAt,
    createdAt: z.iso.datetime(),
  })
  .meta({ id: "JoinRequest" });

/** As the person who asked sees it. */
export const myJoinRequestBody = z
  .strictObject({
    id,
    account: z.strictObject({ id, name: z.string(), kind: z.enum(["company", "agency"]), logoUrl: z.string().nullable() }),
    message,
    status,
    role,
    answeredAt,
    createdAt: z.iso.datetime(),
  })
  .meta({ id: "MyJoinRequest" });

export const joinRequestListQuery = pageQuery.extend({
  status: z.enum(JOIN_REQUEST_STATUSES).optional().meta({ description: "Only requests in this state." }),
});

export const joinRequestListBody = pageBody(joinRequestBody);
export const myJoinRequestListBody = pageBody(myJoinRequestBody);
