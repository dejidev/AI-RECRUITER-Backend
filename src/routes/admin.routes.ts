import { Router } from "express";
import type { ZodOpenApiPathsObject } from "zod-openapi";
import * as admin from "../controllers/admin.controller.js";
import { errorResponse, errorResponses, jsonResponse, requestIdHeaders } from "../lib/openapi.js";
import { requireAuth } from "../middleware/auth.js";
import { requireStaff } from "../middleware/staff.js";
import { permissionsBody, reasonBody, staffMeBody, userParams } from "../schemas/admin.schema.js";
import { SUPER_ADMIN } from "../services/staff.service.js";

/**
 * /v1/admin: tools for platform staff. Each route checks sign-in, then the permission it
 * needs (requireStaff), so a forgotten check fails closed: requireStaff won't run without
 * requireAuth before it.
 */
export const adminRouter = Router();

adminRouter.get("/me", requireAuth, requireStaff(), admin.getStaffMe);
adminRouter.get("/permissions", requireAuth, requireStaff(SUPER_ADMIN), admin.listPermissions);
adminRouter.post("/users/:userId/reset-two-step", requireAuth, requireStaff("users.manage"), admin.resetTwoStep);

const staffOnly = { security: [{ bearerAuth: [] }] };

/** The 403 every admin route can answer. */
const staffForbidden = (id: string, who: string) =>
  errorResponse(
    id,
    `\`FORBIDDEN\` for a caller who isn't ${who}; \`TWO_STEP_REQUIRED\` for staff who haven't turned on two-step verification yet; \`ACCOUNT_DISABLED\` for a suspended account.`,
  );

export const adminPaths: ZodOpenApiPathsObject = {
  "/v1/admin/me": {
    get: {
      tags: ["Admin"],
      summary: "Your staff role and permissions",
      description: "For the admin console, to show only the tools this staff member may use.",
      ...staffOnly,
      responses: {
        200: jsonResponse("The staff member's access.", staffMeBody),
        401: errorResponses.unauthenticated,
        403: staffForbidden("StaffForbidden", "staff"),
        500: errorResponses.internalError,
      },
    },
  },
  "/v1/admin/permissions": {
    get: {
      tags: ["Admin"],
      summary: "Every staff permission",
      description: "The names a staff role can list. Super admins only.",
      ...staffOnly,
      responses: {
        200: jsonResponse("Every permission, with what it allows.", permissionsBody),
        401: errorResponses.unauthenticated,
        403: staffForbidden("SuperAdminForbidden", "a super admin"),
        500: errorResponses.internalError,
      },
    },
  },
  "/v1/admin/users/{userId}/reset-two-step": {
    post: {
      tags: ["Admin"],
      summary: "Turn off a user's two-step verification",
      description:
        "For someone who lost both the phone and the recovery codes, once their identity is checked. Deletes their authenticator secret and recovery codes, signs them out everywhere, records the reason in the audit log and emails them. Needs `users.manage`; a staff member's needs a super admin. Nobody can reset their own.",
      ...staffOnly,
      requestParams: { path: userParams },
      requestBody: { required: true, content: { "application/json": { schema: reasonBody } } },
      responses: {
        204: { description: "Two-step verification is off for the user.", headers: requestIdHeaders },
        400: errorResponses.validationFailed,
        401: errorResponses.unauthenticated,
        403: errorResponse(
          "ResetTwoStepForbidden",
          "`FORBIDDEN`: the caller isn't staff with `users.manage`, the user is staff and the caller isn't a super admin, or the user is the caller. `TWO_STEP_REQUIRED` for staff who haven't turned on two-step verification; `ACCOUNT_DISABLED` for a suspended account.",
        ),
        404: errorResponses.notFound,
        409: errorResponse("TwoStepAlreadyOffForUser", "The user's two-step verification is off already: `CONFLICT`."),
        500: errorResponses.internalError,
      },
    },
  },
};
