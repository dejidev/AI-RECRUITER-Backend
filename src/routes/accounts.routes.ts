import { Router } from "express";
import type { ZodOpenApiPathsObject } from "zod-openapi";
import * as accounts from "../controllers/accounts.controller.js";
import { errorResponse, errorResponses, jsonResponse } from "../lib/openapi.js";
import { requireAccountRole } from "../middleware/account.js";
import { requireAuth } from "../middleware/auth.js";
import { limit } from "../middleware/rate-limit.js";
import {
  accountBody,
  accountListBody,
  accountParams,
  createAccountBody,
  updateOrganisationBody,
} from "../schemas/accounts.schema.js";

/**
 * /v1/accounts: hiring accounts (companies, agencies and individuals). Routes for one
 * account check the caller's role in it with requireAccountRole.
 */
export const accountsRouter = Router();

accountsRouter.post("/", limit(20, 60), requireAuth, accounts.createAccount);
accountsRouter.get("/", requireAuth, accounts.listMyAccounts);
accountsRouter.get("/:accountId", requireAuth, requireAccountRole(), accounts.getAccount);
accountsRouter.patch("/:accountId", requireAuth, requireAccountRole("admin"), accounts.updateAccount);

const signedIn = { security: [{ bearerAuth: [] }] };

const notFound = errorResponse(
  "HiringAccountNotFound",
  "No such hiring account, or the caller isn't in it: `NOT_FOUND`. The same answer either way, so ids can't be used to probe.",
);

export const accountsPaths: ZodOpenApiPathsObject = {
  "/v1/accounts": {
    post: {
      tags: ["Hiring accounts"],
      summary: "Create a hiring account",
      description:
        "A company, an agency or an individual hiring for personal needs. The caller becomes its owner. Each person can own up to 5.",
      ...signedIn,
      requestBody: { required: true, content: { "application/json": { schema: createAccountBody } } },
      responses: {
        201: jsonResponse("The new hiring account.", accountBody),
        400: errorResponses.validationFailed,
        401: errorResponses.unauthenticated,
        403: errorResponse("CreateAccountForbidden", "Staff accounts can't create hiring accounts: `FORBIDDEN`. `ACCOUNT_DISABLED` for a suspended account."),
        409: errorResponse("TooManyAccounts", "The caller owns 5 hiring accounts already: `CONFLICT`."),
        429: errorResponses.rateLimited,
        500: errorResponses.internalError,
      },
    },
    get: {
      tags: ["Hiring accounts"],
      summary: "Your hiring accounts",
      description: "Every hiring account you're in, with your role in each, oldest first.",
      ...signedIn,
      responses: {
        200: jsonResponse("Your hiring accounts.", accountListBody),
        401: errorResponses.unauthenticated,
        403: errorResponses.accountDisabled,
        500: errorResponses.internalError,
      },
    },
  },
  "/v1/accounts/{accountId}": {
    get: {
      tags: ["Hiring accounts"],
      summary: "A hiring account",
      description: "For any member of the account.",
      ...signedIn,
      requestParams: { path: accountParams },
      responses: {
        200: jsonResponse("The hiring account.", accountBody),
        400: errorResponses.validationFailed,
        401: errorResponses.unauthenticated,
        403: errorResponses.accountDisabled,
        404: notFound,
        500: errorResponses.internalError,
      },
    },
    patch: {
      tags: ["Hiring accounts"],
      summary: "Update a hiring account's profile",
      description:
        "For the owner and admins. Only the fields sent change; `null` clears an optional one. A new website brings its domain. The kind can't change.",
      ...signedIn,
      requestParams: { path: accountParams },
      requestBody: { required: true, content: { "application/json": { schema: updateOrganisationBody } } },
      responses: {
        200: jsonResponse("The updated hiring account.", accountBody),
        400: errorResponses.validationFailed,
        401: errorResponses.unauthenticated,
        403: errorResponse("NotAccountAdmin", "The caller is in the account but isn't its owner or an admin: `FORBIDDEN`. `ACCOUNT_DISABLED` for a suspended account."),
        404: notFound,
        500: errorResponses.internalError,
      },
    },
  },
};
