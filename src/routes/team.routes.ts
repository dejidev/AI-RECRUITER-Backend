import { Router } from "express";
import type { ZodOpenApiPathsObject } from "zod-openapi";
import * as team from "../controllers/team.controller.js";
import { errorResponse, errorResponses, jsonResponse, requestIdHeaders } from "../lib/openapi.js";
import { pageQuery } from "../lib/pagination.js";
import { requireAccountPermission } from "../middleware/account.js";
import { requireAuth } from "../middleware/auth.js";
import { limit } from "../middleware/rate-limit.js";
import { accountBody, accountParams } from "../schemas/accounts.schema.js";
import {
  invitationBody,
  invitationListBody,
  invitationListQuery,
  invitationParams,
  invitationPreviewBody,
  invitationTokenParams,
  memberBody,
  memberListBody,
  memberParams,
  sendInvitationBody,
  transferOwnershipBody,
  updateMemberBody,
} from "../schemas/team.schema.js";
import { accountNotFound } from "./accounts.routes.js";

/**
 * A hiring account's team, under /v1/accounts/:accountId: members and invitations. Each
 * route asks for a permission (lib/account-permissions.ts).
 */
export const teamRouter = Router({ mergeParams: true });

teamRouter.get("/members", requireAuth, requireAccountPermission("members.read"), team.listMembers);
teamRouter.patch("/members/:memberId", requireAuth, requireAccountPermission("members.manage"), team.updateMember);
teamRouter.delete("/members/:memberId", requireAuth, requireAccountPermission("members.manage"), team.removeMember);
teamRouter.post("/leave", requireAuth, requireAccountPermission("account.read"), team.leaveAccount);
teamRouter.post("/transfer-ownership", limit(10, 15), requireAuth, requireAccountPermission("ownership.transfer"), team.transferOwnership);

const inviters = [requireAuth, requireAccountPermission("invitations.send")];
teamRouter.get("/invitations", ...inviters, team.listInvitations);
teamRouter.post("/invitations", limit(30, 15), ...inviters, team.sendInvitation);
teamRouter.delete("/invitations/:invitationId", ...inviters, team.cancelInvitation);
teamRouter.post("/invitations/:invitationId/resend", limit(30, 15), ...inviters, team.resendInvitation);

/** /v1/invitations: answering an invitation from its emailed link. */
export const invitationsRouter = Router();

invitationsRouter.get("/:token", limit(60, 15), team.peekInvitation);
invitationsRouter.post("/:token/accept", limit(30, 15), requireAuth, team.acceptInvitation);
invitationsRouter.post("/:token/decline", limit(30, 15), requireAuth, team.declineInvitation);

const signedIn = { security: [{ bearerAuth: [] }] };

const cannotInvite = errorResponse(
  "CannotInvite",
  "The caller's role can't send invitations (team members), or can't manage this one: invitations are for roles below your own, and a lead manages only the team members they invited. `FORBIDDEN`; also `ACCOUNT_DISABLED` for a suspended account.",
);

const cannotManage = errorResponse(
  "CannotManageMember",
  "The caller can't manage members (team members), the member isn't ranked below the caller, the caller is a lead and it isn't one of their team members, or it's the caller themselves: `FORBIDDEN`. `ACCOUNT_DISABLED` for a suspended account.",
);

const memberNotFound = errorResponse(
  "MemberNotFound",
  "No such hiring account or member, or the caller isn't in the account: `NOT_FOUND`.",
);

const linkNotFound = errorResponse(
  "InvitationLinkNotFound",
  "The token isn't one this server made, or its invitation was deleted (its account closed, or its sender left): `NOT_FOUND`.",
);

const linkGone = errorResponse(
  "InvitationLinkGone",
  "The invitation was accepted, declined or cancelled, or has expired; the message says which: `GONE`.",
);

const invitationNotFound = errorResponse(
  "InvitationNotFound",
  "No such hiring account or invitation, the caller isn't in the account, or the caller is a lead and didn't send it: `NOT_FOUND`.",
);

export const teamPaths: ZodOpenApiPathsObject = {
  "/v1/accounts/{accountId}/members": {
    get: {
      tags: ["Team"],
      summary: "List members",
      description: "Every member of the hiring account with their role, newest first. Any member can see them.",
      ...signedIn,
      requestParams: { path: accountParams, query: pageQuery },
      responses: {
        200: jsonResponse("A page of members.", memberListBody),
        400: errorResponses.validationFailed,
        401: errorResponses.unauthenticated,
        403: errorResponses.accountDisabled,
        404: accountNotFound,
        500: errorResponses.internalError,
      },
    },
  },
  "/v1/accounts/{accountId}/members/{memberId}": {
    patch: {
      tags: ["Team"],
      summary: "Change a member's role or lead",
      description:
        "For members ranked below the caller: their role (one below the caller's own) or, for a team member, the lead hiring manager they report to. Leads manage only their own team members, so they can only hand one to another lead. Pending invitations the member could no longer send are cancelled. The owner role moves only by transfer.",
      ...signedIn,
      requestParams: { path: memberParams },
      requestBody: { required: true, content: { "application/json": { schema: updateMemberBody } } },
      responses: {
        200: jsonResponse("The member, changed.", memberBody),
        400: errorResponses.validationFailed,
        401: errorResponses.unauthenticated,
        403: cannotManage,
        404: memberNotFound,
        500: errorResponses.internalError,
      },
    },
    delete: {
      tags: ["Team"],
      summary: "Remove a member",
      description:
        "For members ranked below the caller (for a lead, their own team members). They lose access at once; their pending invitations are deleted, and their team members stay, without a lead.",
      ...signedIn,
      requestParams: { path: memberParams },
      responses: {
        204: { description: "Removed.", headers: requestIdHeaders },
        400: errorResponses.validationFailed,
        401: errorResponses.unauthenticated,
        403: cannotManage,
        404: memberNotFound,
        500: errorResponses.internalError,
      },
    },
  },
  "/v1/accounts/{accountId}/leave": {
    post: {
      tags: ["Team"],
      summary: "Leave the account",
      description: "Any member but the owner, who transfers ownership first.",
      ...signedIn,
      requestParams: { path: accountParams },
      responses: {
        204: { description: "Left.", headers: requestIdHeaders },
        400: errorResponses.validationFailed,
        401: errorResponses.unauthenticated,
        403: errorResponses.accountDisabled,
        404: accountNotFound,
        409: errorResponse("OwnerCantLeave", "The caller is the owner: transfer ownership first. `CONFLICT`."),
        500: errorResponses.internalError,
      },
    },
  },
  "/v1/accounts/{accountId}/transfer-ownership": {
    post: {
      tags: ["Team"],
      summary: "Transfer ownership",
      description:
        "For the owner, with their password: makes another member the owner, and the owner an admin (their pending invitations for admins are cancelled). Nobody can own more than 5 hiring accounts. Both are emailed.",
      ...signedIn,
      requestParams: { path: accountParams },
      requestBody: { required: true, content: { "application/json": { schema: transferOwnershipBody } } },
      responses: {
        200: jsonResponse("The new owner.", memberBody),
        400: errorResponse("TransferOwnershipInvalid", "The body is invalid, or the password is wrong (on the `password` field): `VALIDATION_FAILED`."),
        401: errorResponses.unauthenticated,
        403: errorResponse("NotAccountOwner", "The caller isn't the owner: `FORBIDDEN`. `ACCOUNT_DISABLED` for a suspended account."),
        404: memberNotFound,
        409: errorResponse(
          "CannotTransferOwnership",
          "The member is the caller, or owns 5 hiring accounts already: `CONFLICT`.",
        ),
        429: errorResponses.rateLimited,
        500: errorResponses.internalError,
      },
    },
  },
  "/v1/accounts/{accountId}/invitations": {
    get: {
      tags: ["Team"],
      summary: "List invitations",
      description: "The account's invitations, newest first. Lead hiring managers see only the ones they sent.",
      ...signedIn,
      requestParams: { path: accountParams, query: invitationListQuery },
      responses: {
        200: jsonResponse("A page of invitations.", invitationListBody),
        400: errorResponses.validationFailed,
        401: errorResponses.unauthenticated,
        403: cannotInvite,
        404: accountNotFound,
        500: errorResponses.internalError,
      },
    },
    post: {
      tags: ["Team"],
      summary: "Invite someone",
      description:
        "Emails an invitation to join the account with a role below your own; it works for 7 days. Lead hiring managers invite team members to their own team. Needs a confirmed email address. An account has at most 50 pending invitations and sends at most 100 a day. Individuals' accounts have no other members.",
      ...signedIn,
      requestParams: { path: accountParams },
      requestBody: { required: true, content: { "application/json": { schema: sendInvitationBody } } },
      responses: {
        201: jsonResponse("The invitation. The email is on its way.", invitationBody),
        400: errorResponses.validationFailed,
        401: errorResponses.unauthenticated,
        403: errorResponse(
          "InviteForbidden",
          "The role isn't below the caller's own, a lead named another lead, the caller's email isn't confirmed, or the caller can't invite at all: `FORBIDDEN`. `ACCOUNT_DISABLED` for a suspended account.",
        ),
        404: accountNotFound,
        409: errorResponse(
          "CannotSendInvitation",
          "The address is a member already or has a pending invitation (resend it), the account has 50 pending invitations, or it's an individual's: `CONFLICT`.",
        ),
        429: errorResponses.rateLimited,
        500: errorResponses.internalError,
      },
    },
  },
  "/v1/accounts/{accountId}/invitations/{invitationId}": {
    delete: {
      tags: ["Team"],
      summary: "Cancel an invitation",
      description: "Its link stops working.",
      ...signedIn,
      requestParams: { path: invitationParams },
      responses: {
        204: { description: "Cancelled.", headers: requestIdHeaders },
        400: errorResponses.validationFailed,
        401: errorResponses.unauthenticated,
        403: cannotInvite,
        404: invitationNotFound,
        409: errorResponse("InvitationClosed", "The invitation was accepted, declined or cancelled already: `CONFLICT`."),
        500: errorResponses.internalError,
      },
    },
  },
  "/v1/accounts/{accountId}/invitations/{invitationId}/resend": {
    post: {
      tags: ["Team"],
      summary: "Resend an invitation",
      description:
        "Emails the same link again and gives it 7 more days, also after it expired. At most 4 emails per invitation, 10 minutes apart.",
      ...signedIn,
      requestParams: { path: invitationParams },
      responses: {
        200: jsonResponse("The invitation, with its new expiry.", invitationBody),
        400: errorResponses.validationFailed,
        401: errorResponses.unauthenticated,
        403: cannotInvite,
        404: invitationNotFound,
        409: errorResponse(
          "CannotResendInvitation",
          "The invitation was answered or cancelled, or was sent 4 times already: `CONFLICT`.",
        ),
        429: errorResponse(
          "ResendTooSoon",
          "The invitation was sent less than 10 minutes ago: `RATE_LIMITED`, with `Retry-After` in seconds. Also the per-address rate limit.",
        ),
        500: errorResponses.internalError,
      },
    },
  },
  "/v1/invitations/{token}": {
    get: {
      tags: ["Team"],
      summary: "See an invitation",
      description:
        "For the page the invitation email links to (`/invitation?token=...`): who invited whom to which account, and as what. No sign-in needed: the token is the key.",
      requestParams: { path: invitationTokenParams },
      responses: {
        200: jsonResponse("The invitation.", invitationPreviewBody),
        400: errorResponses.validationFailed,
        404: linkNotFound,
        410: linkGone,
        429: errorResponses.rateLimited,
        500: errorResponses.internalError,
      },
    },
  },
  "/v1/invitations/{token}/accept": {
    post: {
      tags: ["Team"],
      summary: "Accept an invitation",
      description:
        "Joins the account with the invitation's role. The caller must be signed in with the address it was sent to (someone new signs up first), and accepting confirms that address. Staff can't join.",
      ...signedIn,
      requestParams: { path: invitationTokenParams },
      responses: {
        200: jsonResponse("The hiring account joined, with the caller's role.", accountBody),
        400: errorResponses.validationFailed,
        401: errorResponses.unauthenticated,
        403: errorResponse(
          "CannotAcceptInvitation",
          "The invitation is for another address, or the caller is staff: `FORBIDDEN`. `ACCOUNT_DISABLED` for a suspended account.",
        ),
        404: linkNotFound,
        409: errorResponse("AlreadyAMember", "The caller is in the account already: `CONFLICT`."),
        410: linkGone,
        429: errorResponses.rateLimited,
        500: errorResponses.internalError,
      },
    },
  },
  "/v1/invitations/{token}/decline": {
    post: {
      tags: ["Team"],
      summary: "Decline an invitation",
      description: "The link stops working. The caller must be signed in with the address it was sent to.",
      ...signedIn,
      requestParams: { path: invitationTokenParams },
      responses: {
        204: { description: "Declined.", headers: requestIdHeaders },
        400: errorResponses.validationFailed,
        401: errorResponses.unauthenticated,
        403: errorResponse(
          "CannotDeclineInvitation",
          "The invitation is for another address: `FORBIDDEN`. `ACCOUNT_DISABLED` for a suspended account.",
        ),
        404: linkNotFound,
        410: linkGone,
        429: errorResponses.rateLimited,
        500: errorResponses.internalError,
      },
    },
  },
};
