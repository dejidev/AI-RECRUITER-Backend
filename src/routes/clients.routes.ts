import { Router } from "express";
import type { ZodOpenApiPathsObject } from "zod-openapi";
import * as clients from "../controllers/clients.controller.js";
import { errorResponse, errorResponses, jsonResponse, requestIdHeaders } from "../lib/openapi.js";
import { requireAccountPermission } from "../middleware/account.js";
import { requireAuth } from "../middleware/auth.js";
import { accountParams } from "../schemas/accounts.schema.js";
import { clientBody, clientListBody, clientParams, createClientBody, updateClientBody } from "../schemas/clients.schema.js";
import { accountNotFound } from "./accounts.routes.js";

/** An agency's clients, under /v1/accounts/:accountId/clients. Every member sees them; leads and above manage them. */
export const clientsRouter = Router({ mergeParams: true });

const managers = [requireAuth, requireAccountPermission("clients.manage")];
clientsRouter.get("/", requireAuth, requireAccountPermission("account.read"), clients.listClients);
clientsRouter.post("/", ...managers, clients.createClient);
clientsRouter.patch("/:clientId", ...managers, clients.updateClient);
clientsRouter.delete("/:clientId", ...managers, clients.deleteClient);

const signedIn = { security: [{ bearerAuth: [] }] };
const tags = ["Agency clients"];

const notManager = errorResponse(
  "CannotManageClients",
  "The caller is a team member: only the owner, admins and lead hiring managers manage clients. `FORBIDDEN`; `ACCOUNT_DISABLED` for a suspended account.",
);
const notAgency = errorResponse("NotAnAgency", "The account isn't an agency: only agencies have clients. `CONFLICT`.");
const clientNotFound = errorResponse(
  "AgencyClientNotFound",
  "No such hiring account or client, or the caller isn't in the account: `NOT_FOUND`.",
);
const nameTaken = errorResponse(
  "AgencyClientConflict",
  "Another client has this name (in any case), the account isn't an agency, or (adding) it has 500 clients: `CONFLICT`.",
);

export const clientPaths: ZodOpenApiPathsObject = {
  "/v1/accounts/{accountId}/clients": {
    get: {
      tags,
      summary: "An agency's clients",
      description: "For any member. Every client, by name: an agency has at most 500.",
      ...signedIn,
      requestParams: { path: accountParams },
      responses: {
        200: jsonResponse("The agency's clients.", clientListBody),
        400: errorResponses.validationFailed,
        401: errorResponses.unauthenticated,
        403: errorResponses.accountDisabled,
        404: accountNotFound,
        409: notAgency,
        500: errorResponses.internalError,
      },
    },
    post: {
      tags,
      summary: "Add a client",
      description: "For the owner, admins and lead hiring managers of an agency. Names are unique within the agency, in any case.",
      ...signedIn,
      requestParams: { path: accountParams },
      requestBody: { required: true, content: { "application/json": { schema: createClientBody } } },
      responses: {
        201: jsonResponse("The new client.", clientBody),
        400: errorResponses.validationFailed,
        401: errorResponses.unauthenticated,
        403: notManager,
        404: accountNotFound,
        409: nameTaken,
        500: errorResponses.internalError,
      },
    },
  },
  "/v1/accounts/{accountId}/clients/{clientId}": {
    patch: {
      tags,
      summary: "Change a client",
      description: "For the owner, admins and lead hiring managers. Only the fields sent change.",
      ...signedIn,
      requestParams: { path: clientParams },
      requestBody: { required: true, content: { "application/json": { schema: updateClientBody } } },
      responses: {
        200: jsonResponse("The changed client.", clientBody),
        400: errorResponses.validationFailed,
        401: errorResponses.unauthenticated,
        403: notManager,
        404: clientNotFound,
        409: nameTaken,
        500: errorResponses.internalError,
      },
    },
    delete: {
      tags,
      summary: "Delete a client",
      description: "For the owner, admins and lead hiring managers.",
      ...signedIn,
      requestParams: { path: clientParams },
      responses: {
        204: { description: "Deleted.", headers: requestIdHeaders },
        400: errorResponses.validationFailed,
        401: errorResponses.unauthenticated,
        403: notManager,
        404: clientNotFound,
        409: notAgency,
        500: errorResponses.internalError,
      },
    },
  },
};
