import { Router } from "express";
import type { ZodOpenApiPathsObject } from "zod-openapi";
import * as admin from "../controllers/admin.controller.js";
import { errorResponse, errorResponses, jsonResponse } from "../lib/openapi.js";
import { requireAuth } from "../middleware/auth.js";
import { requireStaff } from "../middleware/staff.js";
import { permissionsBody, staffMeBody } from "../schemas/admin.schema.js";
import { SUPER_ADMIN } from "../services/staff.service.js";

/**
 * /v1/admin: tools for platform staff. Each route checks sign-in, then the permission it
 * needs (requireStaff), so a forgotten check fails closed: requireStaff won't run without
 * requireAuth before it.
 */
export const adminRouter = Router();

adminRouter.get("/me", requireAuth, requireStaff(), admin.getStaffMe);
adminRouter.get("/permissions", requireAuth, requireStaff(SUPER_ADMIN), admin.listPermissions);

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
};
