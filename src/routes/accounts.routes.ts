import { Router } from "express";
import type { ZodOpenApiPathsObject } from "zod-openapi";
import * as accounts from "../controllers/accounts.controller.js";
import { z } from "zod";
import { errorResponse, errorResponses, jsonResponse, requestIdHeaders } from "../lib/openapi.js";
import { requireAccountPermission } from "../middleware/account.js";
import { requireAuth } from "../middleware/auth.js";
import { limit } from "../middleware/rate-limit.js";
import { upload } from "../middleware/upload.js";
import {
  accountBody,
  accountListBody,
  accountParams,
  confirmDomainBody,
  createAccountBody,
  domainVerificationBody,
  domainVerificationResultBody,
  lookupBody,
  lookupQuery,
  updateOrganisationBody,
} from "../schemas/accounts.schema.js";

/**
 * /v1/accounts: hiring accounts (companies, agencies and individuals). Routes for one
 * account check the caller's permissions in it with requireAccountPermission.
 */
export const accountsRouter = Router();

accountsRouter.post("/", limit(20, 60), requireAuth, accounts.createAccount);
accountsRouter.get("/", requireAuth, accounts.listMyAccounts);
// Before /:accountId, which would take "lookup" for an id.
accountsRouter.get("/lookup", limit(60, 15), requireAuth, accounts.lookupAccounts);
accountsRouter.get("/:accountId", requireAuth, requireAccountPermission("account.read"), accounts.getAccount);
accountsRouter.patch("/:accountId", requireAuth, requireAccountPermission("account.edit"), accounts.updateAccount);
// The role is checked before the file is read.
accountsRouter.put("/:accountId/logo", limit(30, 15), requireAuth, requireAccountPermission("account.edit"), upload.single("logo"), accounts.setLogo);
accountsRouter.delete("/:accountId/logo", requireAuth, requireAccountPermission("account.edit"), accounts.removeLogo);
accountsRouter.get("/:accountId/logo", accounts.getLogo);
accountsRouter.post(
  "/:accountId/domain-verification",
  limit(10, 60),
  requireAuth,
  requireAccountPermission("account.edit"),
  accounts.requestDomainVerification,
);
accountsRouter.post(
  "/:accountId/domain-verification/confirm",
  limit(20, 15),
  requireAuth,
  requireAccountPermission("account.edit"),
  accounts.confirmDomainVerification,
);

const signedIn = { security: [{ bearerAuth: [] }] };

const notAdmin = errorResponse(
  "NotAccountAdmin",
  "The caller is in the account but isn't its owner or an admin: `FORBIDDEN`. `ACCOUNT_DISABLED` for a suspended account.",
);

const cannotVerify = errorResponse(
  "CannotVerifyDomain",
  "`CONFLICT`: the account is an individual's, has no website on its own domain, or is verified already; or, when confirming, no code was asked for or the website changed since.",
);

export const accountNotFound = errorResponse(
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
  "/v1/accounts/lookup": {
    get: {
      tags: ["Hiring accounts"],
      summary: "Find a company or agency",
      description:
        "So someone can ask to join an existing company or agency instead of creating a duplicate. Matches the domain of a website or work email address first (verified accounts first), then names containing the query; at most 10. Only active companies and agencies, never individuals, showing only what a job listing would.",
      ...signedIn,
      requestParams: { query: lookupQuery },
      responses: {
        200: jsonResponse("The matching accounts, best first.", lookupBody),
        400: errorResponses.validationFailed,
        401: errorResponses.unauthenticated,
        403: errorResponses.accountDisabled,
        429: errorResponses.rateLimited,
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
        404: accountNotFound,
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
        403: notAdmin,
        404: accountNotFound,
        500: errorResponses.internalError,
      },
    },
  },
  "/v1/accounts/{accountId}/logo": {
    get: {
      tags: ["Hiring accounts"],
      summary: "A hiring account's logo",
      description:
        "Public, for `<img src>`: redirects to a link to the image that works for 5 minutes. Use the `logoUrl` an account gives, which changes with the logo.",
      requestParams: { path: accountParams },
      responses: {
        302: { description: "Redirects to the image.", headers: requestIdHeaders },
        400: errorResponses.validationFailed,
        404: errorResponse("NoLogo", "No such hiring account, or it has no logo: `NOT_FOUND`."),
        500: errorResponses.internalError,
      },
    },
    put: {
      tags: ["Hiring accounts"],
      summary: "Upload a logo",
      description:
        "For the owner and admins of a company or agency. A PNG, JPEG or WebP image up to 2 MB, recognised from its contents; resize it before uploading. Replaces the old logo.",
      ...signedIn,
      requestParams: { path: accountParams },
      requestBody: {
        required: true,
        content: {
          "multipart/form-data": {
            schema: z.object({ logo: z.string().meta({ format: "binary", description: "The image file." }) }),
          },
        },
      },
      responses: {
        200: jsonResponse("The hiring account, with its new `logoUrl`.", accountBody),
        400: errorResponse("LogoMissing", "No file in the `logo` field, or an empty one: `INVALID_UPLOAD`."),
        401: errorResponses.unauthenticated,
        403: notAdmin,
        404: accountNotFound,
        409: errorResponse("IndividualsHaveNoLogo", "Individual hiring accounts don't have logos: `CONFLICT`."),
        413: errorResponse("LogoTooLarge", "The image is over 2 MB: `FILE_TOO_LARGE`."),
        415: errorResponse("LogoNotAnImage", "The file isn't a PNG, JPEG or WebP image: `UNSUPPORTED_MEDIA_TYPE`."),
        429: errorResponses.rateLimited,
        500: errorResponses.internalError,
      },
    },
    delete: {
      tags: ["Hiring accounts"],
      summary: "Remove the logo",
      description: "For the owner and admins. Deletes the image. Answers the same if there was none.",
      ...signedIn,
      requestParams: { path: accountParams },
      responses: {
        204: { description: "There's no logo now.", headers: requestIdHeaders },
        400: errorResponses.validationFailed,
        401: errorResponses.unauthenticated,
        403: notAdmin,
        404: accountNotFound,
        500: errorResponses.internalError,
      },
    },
  },
  "/v1/accounts/{accountId}/domain-verification": {
    post: {
      tags: ["Hiring accounts"],
      summary: "Verify the account's domain",
      description:
        "For the owner and admins of a company or agency whose website is on its own domain. Emails a 6-digit code to an address at exactly that domain; send it to `/confirm` within 30 minutes. If the address is your own and already confirmed, the account is verified at once. At most one code a minute and 5 a day per account. Verified accounts rank first in lookup, and people with a confirmed email at the domain join them without asking (see join requests).",
      ...signedIn,
      requestParams: { path: accountParams },
      requestBody: { required: true, content: { "application/json": { schema: domainVerificationBody } } },
      responses: {
        200: jsonResponse("Verified at once, or the code was sent.", domainVerificationResultBody),
        400: errorResponses.validationFailed,
        401: errorResponses.unauthenticated,
        403: notAdmin,
        404: accountNotFound,
        409: cannotVerify,
        429: errorResponses.rateLimited,
        500: errorResponses.internalError,
      },
    },
  },
  "/v1/accounts/{accountId}/domain-verification/confirm": {
    post: {
      tags: ["Hiring accounts"],
      summary: "Enter the domain verification code",
      description:
        "Checks the latest code sent. After 5 wrong tries, or 30 minutes, ask for a new one.",
      ...signedIn,
      requestParams: { path: accountParams },
      requestBody: { required: true, content: { "application/json": { schema: confirmDomainBody } } },
      responses: {
        200: jsonResponse("The account, now verified.", accountBody),
        400: errorResponses.validationFailed,
        401: errorResponses.unauthenticated,
        403: notAdmin,
        404: accountNotFound,
        409: cannotVerify,
        429: errorResponses.rateLimited,
        500: errorResponses.internalError,
      },
    },
  },
};
