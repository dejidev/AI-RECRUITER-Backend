import { z } from "zod";
import { pageBody, pageQuery } from "../lib/pagination.js";
import { ACCOUNT_ROLES, accountParams } from "./accounts.schema.js";
import { email } from "./auth.schema.js";
import { id } from "./common.schema.js";

/*
 * A hiring account's team: its members and invitations.
 */

export const memberParams = accountParams.extend({ memberId: id });

export const memberBody = z
  .strictObject({
    id: id.meta({ description: "The membership's id, as used in member paths. Not the user's id." }),
    userId: id,
    name: z.string(),
    email: z.string(),
    role: z.enum(ACCOUNT_ROLES),
    leadId: id.nullable().meta({
      description: "For a team member: the membership id of the lead hiring manager they report to, if any.",
    }),
    joinedAt: z.iso.datetime(),
  })
  .meta({ id: "Member" });

export const memberListBody = pageBody(memberBody);

/** Roles an invitation can give. Ownership moves only by transfer. */
export const INVITABLE_ROLES = ["admin", "lead_hiring_manager", "team_member"] as const;
export const INVITATION_STATUSES = ["pending", "accepted", "declined", "cancelled"] as const;

export const invitationParams = accountParams.extend({ invitationId: id });

export const sendInvitationBody = z
  .strictObject({
    email,
    role: z.enum(INVITABLE_ROLES).meta({ description: "A role below your own. Lead hiring managers invite only team members." }),
    leadId: id.nullable().optional().meta({
      description:
        "For a team member: the membership id of the lead hiring manager they'll report to. A lead's invitations always name the lead who sent them.",
    }),
  })
  .meta({ id: "SendInvitation" });
export type SendInvitationInput = z.infer<typeof sendInvitationBody>;

export const invitationBody = z
  .strictObject({
    id,
    email: z.string(),
    role: z.enum(INVITABLE_ROLES),
    leadId: id.nullable(),
    invitedBy: z.strictObject({ memberId: id, name: z.string() }),
    status: z.enum(INVITATION_STATUSES),
    sendCount: z.number().int().meta({ description: "How many times it was emailed: at most 4." }),
    lastSentAt: z.iso.datetime(),
    expiresAt: z.iso.datetime().meta({ description: "7 days after the last send. Resending an expired invitation renews it." }),
    answeredAt: z.iso.datetime().nullable().meta({ description: "When it was accepted, declined or cancelled." }),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: "Invitation" });

export const invitationListQuery = pageQuery.extend({
  status: z.enum(INVITATION_STATUSES).optional().meta({ description: "Only invitations in this state." }),
});

export const invitationListBody = pageBody(invitationBody);

export const invitationTokenParams = z.object({
  token: z.string().max(200).meta({ description: "The token from the invitation email's link." }),
});

export const invitationPreviewBody = z
  .strictObject({
    account: z.strictObject({
      id,
      name: z.string(),
      kind: z.enum(["company", "agency", "individual"]),
      logoUrl: z.string().nullable(),
    }),
    invitedBy: z.strictObject({ name: z.string() }),
    role: z.enum(INVITABLE_ROLES),
    email: z.string().meta({ description: "The address it was sent to: only an account with it can accept." }),
    expiresAt: z.iso.datetime(),
  })
  .meta({ id: "InvitationPreview" });

export const updateMemberBody = z
  .strictObject({
    role: z.enum(INVITABLE_ROLES).optional().meta({ description: "A role below your own. The owner role moves only by transfer." }),
    leadId: id.nullable().optional().meta({
      description: "For a team member: the membership id of the lead hiring manager they report to; `null` for none.",
    }),
  })
  .refine((body) => body.role !== undefined || body.leadId !== undefined, { message: "send role, leadId or both" })
  .meta({ id: "UpdateMember" });
export type UpdateMemberInput = z.infer<typeof updateMemberBody>;

export const transferOwnershipBody = z
  .strictObject({
    memberId: id.meta({ description: "The membership id of the member to make owner." }),
    password: z.string().min(1, "is required").max(128, "must be 128 characters or fewer").meta({ format: "password" }),
  })
  .meta({ id: "TransferOwnership" });
export type TransferOwnershipInput = z.infer<typeof transferOwnershipBody>;
