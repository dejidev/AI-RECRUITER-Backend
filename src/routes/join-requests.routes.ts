import { Router } from "express";
import type { ZodOpenApiPathsObject } from "zod-openapi";
import * as joinRequests from "../controllers/join-requests.controller.js";
import { errorResponse, errorResponses, jsonResponse, requestIdHeaders } from "../lib/openapi.js";
import { requireAccountPermission } from "../middleware/account.js";
import { requireAuth } from "../middleware/auth.js";
import { limit } from "../middleware/rate-limit.js";
import { accountParams } from "../schemas/accounts.schema.js";
import {
  approveJoinRequestBody,
  askToJoinBody,
  joinRequestBody,
  joinRequestListBody,
  joinRequestListQuery,
  joinRequestParams,
  myJoinRequestBody,
  myJoinRequestListBody,
  myJoinRequestParams,
} from "../schemas/join-requests.schema.js";
import { accountNotFound } from "./accounts.routes.js";

/**
 * Join requests, under /v1/accounts/:accountId/join-requests: anyone signed in asks; the
 * owner and admins answer. Asking isn't behind requireAccountPermission, since the person
 * isn't a member yet.
 */
export const accountJoinRequestsRouter = Router({ mergeParams: true });

const reviewers = [requireAuth, requireAccountPermission("join-requests.review")];
accountJoinRequestsRouter.post("/", limit(20, 60), requireAuth, joinRequests.askToJoin);
accountJoinRequestsRouter.get("/", ...reviewers, joinRequests.listJoinRequests);
accountJoinRequestsRouter.post("/:requestId/approve", limit(60, 15), ...reviewers, joinRequests.approveJoinRequest);
accountJoinRequestsRouter.post("/:requestId/reject", limit(60, 15), ...reviewers, joinRequests.rejectJoinRequest);

/** /v1/join-requests: the caller's own requests. */
export const myJoinRequestsRouter = Router();

myJoinRequestsRouter.get("/", requireAuth, joinRequests.listMyJoinRequests);
myJoinRequestsRouter.delete("/:requestId", requireAuth, joinRequests.withdrawJoinRequest);

const signedIn = { security: [{ bearerAuth: [] }] };
const tags = ["Join requests"];

const notReviewer = errorResponse(
  "NotJoinRequestReviewer",
  "The caller is in the account but isn't its owner or an admin, or (approving) the role isn't below their own: `FORBIDDEN`. `ACCOUNT_DISABLED` for a suspended account.",
);

const joinRequestNotFound = errorResponse(
  "JoinRequestNotFound",
  "No such hiring account or join request, or the caller isn't in the account: `NOT_FOUND`.",
);

const alreadyAnswered = errorResponse(
  "JoinRequestAnswered",
  "The request was approved, rejected or withdrawn already, or (approving) the person is a member already: `CONFLICT`.",
);

export const joinRequestPaths: ZodOpenApiPathsObject = {
  "/v1/accounts/{accountId}/join-requests": {
    post: {
      tags,
      summary: "Ask to join a company or agency",
      description:
        "For anyone signed in with a confirmed email address; find the account with lookup. If the account is verified (by its domain or by staff) and your email address is at its domain, you join at once as a team member and the answer's status is `approved`. Otherwise the owner and admins are emailed to approve or reject it, and you're emailed their answer. One pending request per account, at most 10 pending in all; after a rejection, you can ask again 7 days later.",
      ...signedIn,
      requestParams: { path: accountParams },
      requestBody: { required: false, content: { "application/json": { schema: askToJoinBody } } },
      responses: {
        201: jsonResponse("The request: `pending`, or `approved` if you joined at once.", myJoinRequestBody),
        400: errorResponses.validationFailed,
        401: errorResponses.unauthenticated,
        403: errorResponse(
          "CannotAskToJoin",
          "The caller's email address isn't confirmed, or the caller is staff: `FORBIDDEN`. `ACCOUNT_DISABLED` for a suspended account.",
        ),
        404: errorResponse(
          "JoinableAccountNotFound",
          "No such company or agency, or it's an individual's account, or not active: `NOT_FOUND`.",
        ),
        409: errorResponse(
          "CannotAskAgain",
          "The caller is a member already, has a pending request to this account, has 10 pending requests, or was turned down less than 7 days ago (the message says when to try again): `CONFLICT`.",
        ),
        429: errorResponses.rateLimited,
        500: errorResponses.internalError,
      },
    },
    get: {
      tags,
      summary: "The account's join requests",
      description: "For the owner and admins. Newest first.",
      ...signedIn,
      requestParams: { path: accountParams, query: joinRequestListQuery },
      responses: {
        200: jsonResponse("A page of join requests.", joinRequestListBody),
        400: errorResponses.validationFailed,
        401: errorResponses.unauthenticated,
        403: notReviewer,
        404: accountNotFound,
        500: errorResponses.internalError,
      },
    },
  },
  "/v1/accounts/{accountId}/join-requests/{requestId}/approve": {
    post: {
      tags,
      summary: "Approve a join request",
      description:
        "For the owner and admins. The person joins with the role given, below your own (team member if left out), and is emailed. Pending invitations to their address in this account are cancelled.",
      ...signedIn,
      requestParams: { path: joinRequestParams },
      requestBody: { required: false, content: { "application/json": { schema: approveJoinRequestBody } } },
      responses: {
        200: jsonResponse("The approved request.", joinRequestBody),
        400: errorResponses.validationFailed,
        401: errorResponses.unauthenticated,
        403: notReviewer,
        404: joinRequestNotFound,
        409: alreadyAnswered,
        429: errorResponses.rateLimited,
        500: errorResponses.internalError,
      },
    },
  },
  "/v1/accounts/{accountId}/join-requests/{requestId}/reject": {
    post: {
      tags,
      summary: "Reject a join request",
      description: "For the owner and admins. The person is emailed, and can ask again 7 days later.",
      ...signedIn,
      requestParams: { path: joinRequestParams },
      responses: {
        200: jsonResponse("The rejected request.", joinRequestBody),
        400: errorResponses.validationFailed,
        401: errorResponses.unauthenticated,
        403: notReviewer,
        404: joinRequestNotFound,
        409: alreadyAnswered,
        429: errorResponses.rateLimited,
        500: errorResponses.internalError,
      },
    },
  },
  "/v1/join-requests": {
    get: {
      tags,
      summary: "Your join requests",
      description: "The requests you made, newest first.",
      ...signedIn,
      requestParams: { query: joinRequestListQuery },
      responses: {
        200: jsonResponse("A page of your join requests.", myJoinRequestListBody),
        400: errorResponses.validationFailed,
        401: errorResponses.unauthenticated,
        403: errorResponses.accountDisabled,
        500: errorResponses.internalError,
      },
    },
  },
  "/v1/join-requests/{requestId}": {
    delete: {
      tags,
      summary: "Withdraw a join request",
      description: "Your own pending request. It stays in your list as `cancelled`.",
      ...signedIn,
      requestParams: { path: myJoinRequestParams },
      responses: {
        204: { description: "Withdrawn.", headers: requestIdHeaders },
        400: errorResponses.validationFailed,
        401: errorResponses.unauthenticated,
        403: errorResponses.accountDisabled,
        404: errorResponse("MyJoinRequestNotFound", "No such join request, or it isn't the caller's: `NOT_FOUND`."),
        409: errorResponse("JoinRequestNotPending", "It was approved, rejected or withdrawn already: `CONFLICT`."),
        500: errorResponses.internalError,
      },
    },
  },
};
