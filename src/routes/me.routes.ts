import { Router } from "express";
import type { ZodOpenApiPathsObject } from "zod-openapi";
import * as me from "../controllers/me.controller.js";
import * as twoStep from "../controllers/two-step.controller.js";
import { errorResponse, errorResponses, jsonResponse, requestIdHeaders } from "../lib/openapi.js";
import { pageBody, pageQuery } from "../lib/pagination.js";
import { requireAuth } from "../middleware/auth.js";
import { limit } from "../middleware/rate-limit.js";
import {
  changeEmailBody,
  changePasswordBody,
  confirmEmailChangeBody,
  messageBody,
  undoEmailChangeBody,
} from "../schemas/auth.schema.js";
import {
  meBody,
  notificationSettingsBody,
  sessionBody,
  sessionParams,
  updateMeBody,
  updateNotificationSettingsBody,
} from "../schemas/me.schema.js";
import {
  disableTwoStepBody,
  enableTwoStepBody,
  newRecoveryCodesBody,
  recoveryCodesBody,
  twoStepSetupBody,
  twoStepStatusBody,
} from "../schemas/two-step.schema.js";

/**
 * /v1/me: the signed-in user's own account. Sign-in is checked route by route, because
 * some later ones (such as confirming an email change from its link) are public.
 */
export const meRouter = Router();

meRouter.get("/", requireAuth, me.getMe);
meRouter.patch("/", requireAuth, me.updateMe);
// Limited, so a stolen access token can't be used to guess the current password.
meRouter.post("/change-password", limit(10, 15), requireAuth, me.changePassword);
// Each account also gets at most one link a minute (the service checks, without saying).
meRouter.post("/change-email", limit(10, 60), requireAuth, me.changeEmail);
// Public: the link may be opened on another device.
meRouter.post("/change-email/confirm", limit(30, 15), me.confirmEmailChange);
meRouter.post("/change-email/undo", limit(30, 15), me.undoEmailChange);
meRouter.get("/notification-settings", requireAuth, me.getNotificationSettings);
meRouter.patch("/notification-settings", requireAuth, me.updateNotificationSettings);
meRouter.get("/two-step", requireAuth, twoStep.getTwoStep);
meRouter.post("/two-step/setup", limit(10, 15), requireAuth, twoStep.setUpTwoStep);
meRouter.post("/two-step/enable", limit(10, 15), requireAuth, twoStep.enableTwoStep);
meRouter.post("/two-step/recovery-codes", limit(10, 15), requireAuth, twoStep.newRecoveryCodes);
meRouter.post("/two-step/disable", limit(10, 15), requireAuth, twoStep.disableTwoStep);
meRouter.get("/sessions", requireAuth, me.listSessions);
meRouter.delete("/sessions/:sessionId", requireAuth, me.endSession);

const signedIn = {
  security: [{ bearerAuth: [] }],
};

export const mePaths: ZodOpenApiPathsObject = {
  "/v1/me": {
    get: {
      tags: ["Me"],
      summary: "The signed-in user",
      ...signedIn,
      responses: {
        200: jsonResponse("The signed-in user.", meBody),
        401: errorResponses.unauthenticated,
        403: errorResponses.accountDisabled,
        500: errorResponses.internalError,
      },
    },
    patch: {
      tags: ["Me"],
      summary: "Change your name or phone number",
      description: "Send either field or both. A field left out stays as it is.",
      ...signedIn,
      requestBody: { required: true, content: { "application/json": { schema: updateMeBody } } },
      responses: {
        200: jsonResponse("The user, after the change.", meBody),
        400: errorResponses.validationFailed,
        401: errorResponses.unauthenticated,
        403: errorResponses.accountDisabled,
        500: errorResponses.internalError,
      },
    },
  },
  "/v1/me/change-email": {
    post: {
      tags: ["Me"],
      summary: "Change your email address",
      description:
        "Needs the password. A link to confirm goes to the new address, and the address changes only when it's opened. If the new address already has an account, its owner gets a notice instead, and the answer is the same, so nobody can use this to find out who has an account. At most one email a minute per account; asking again sooner gets the same answer and sends nothing.",
      ...signedIn,
      requestBody: { required: true, content: { "application/json": { schema: changeEmailBody } } },
      responses: {
        202: jsonResponse("Accepted.", messageBody),
        400: errorResponse(
          "ChangeEmailRefused",
          "`VALIDATION_FAILED`: the password is wrong (on `password`; not a 401, as the session is fine), or the new address is invalid or already this account's (on `newEmail`).",
        ),
        401: errorResponses.unauthenticated,
        403: errorResponses.accountDisabled,
        429: errorResponses.rateLimited,
        500: errorResponses.internalError,
      },
    },
  },
  "/v1/me/change-email/confirm": {
    post: {
      tags: ["Me"],
      summary: "Confirm a new email address",
      description:
        "The link in the email opens the frontend's `/confirm-email-change` page, which sends its `token` here. Changes the address, which counts as confirmed; everyone stays signed in. If the old address was confirmed, it gets a notice with a link to undo the change for 7 days. Each link works once, for 24 hours, and only while the account still has the address it had when the link was made. No sign-in needed: the link may be opened on another device.",
      requestBody: { required: true, content: { "application/json": { schema: confirmEmailChangeBody } } },
      responses: {
        204: { description: "The email address is changed.", headers: requestIdHeaders },
        400: errorResponse(
          "ConfirmEmailChangeRefused",
          "No token (`VALIDATION_FAILED`), or the link is unknown, used or expired (`INVALID_TOKEN`): ask for a new one.",
        ),
        409: errorResponse("EmailTaken", "Another account took the address after the link was sent: `CONFLICT`."),
        429: errorResponses.rateLimited,
        500: errorResponses.internalError,
      },
    },
  },
  "/v1/me/change-email/undo": {
    post: {
      tags: ["Me"],
      summary: "Undo an email change",
      description:
        "The link in the notice sent to the old address opens the frontend's `/undo-email-change` page, which sends its `token` here. Puts the old address back, counts it as confirmed, and signs out every device; the owner should then set a new password with forgot-password. Each link works once, for 7 days, and only while the account still has the address it was changed to.",
      requestBody: { required: true, content: { "application/json": { schema: undoEmailChangeBody } } },
      responses: {
        204: { description: "The old email address is back, and every device is signed out.", headers: requestIdHeaders },
        400: errorResponse(
          "UndoEmailChangeRefused",
          "No token (`VALIDATION_FAILED`), or the link is unknown, used or expired (`INVALID_TOKEN`).",
        ),
        409: errorResponse("OldEmailTaken", "Another account has the old address now: `CONFLICT`."),
        429: errorResponses.rateLimited,
        500: errorResponses.internalError,
      },
    },
  },
  "/v1/me/notification-settings": {
    get: {
      tags: ["Me"],
      summary: "Which emails you get",
      description:
        "Each topic is on or off. Until the first change, every topic has its default. Emails about the account's security (new sign-ins, password and email changes, lockouts) aren't a topic: they always go.",
      ...signedIn,
      responses: {
        200: jsonResponse("The settings.", notificationSettingsBody),
        401: errorResponses.unauthenticated,
        403: errorResponses.accountDisabled,
        500: errorResponses.internalError,
      },
    },
    patch: {
      tags: ["Me"],
      summary: "Change which emails you get",
      description: "Send only the topics to change; the others stay as they are.",
      ...signedIn,
      requestBody: { required: true, content: { "application/json": { schema: updateNotificationSettingsBody } } },
      responses: {
        200: jsonResponse("All the settings, after the change.", notificationSettingsBody),
        400: errorResponses.validationFailed,
        401: errorResponses.unauthenticated,
        403: errorResponses.accountDisabled,
        500: errorResponses.internalError,
      },
    },
  },
  "/v1/me/two-step": {
    get: {
      tags: ["Me"],
      summary: "Two-step verification status",
      ...signedIn,
      responses: {
        200: jsonResponse("Whether it's on, since when, and how many recovery codes are left.", twoStepStatusBody),
        401: errorResponses.unauthenticated,
        403: errorResponses.accountDisabled,
        500: errorResponses.internalError,
      },
    },
  },
  "/v1/me/two-step/setup": {
    post: {
      tags: ["Me"],
      summary: "Start setting up two-step verification",
      description:
        "Returns a new secret for an authenticator app, and the `otpauth://` link to show as a QR code. Two-step isn't on until `/v1/me/two-step/enable` gets a code from the app. Starting again replaces the secret.",
      ...signedIn,
      responses: {
        200: jsonResponse("The secret, and the link for the QR code.", twoStepSetupBody),
        401: errorResponses.unauthenticated,
        403: errorResponses.accountDisabled,
        409: errorResponse("TwoStepAlreadyOn", "Two-step verification is already on: `CONFLICT`."),
        429: errorResponses.rateLimited,
        500: errorResponses.internalError,
      },
    },
  },
  "/v1/me/two-step/enable": {
    post: {
      tags: ["Me"],
      summary: "Turn on two-step verification",
      description:
        "Needs the password, so a stolen session can't turn it on and lock the owner out, and a code from the app, to show it's set up. Returns 10 recovery codes, once, and emails the owner.",
      ...signedIn,
      requestBody: { required: true, content: { "application/json": { schema: enableTwoStepBody } } },
      responses: {
        200: jsonResponse("Two-step verification is on.", recoveryCodesBody),
        400: errorResponse(
          "EnableTwoStepRefused",
          "`VALIDATION_FAILED`: the password is wrong (on `password`), or the code is malformed, wrong or expired (on `code`).",
        ),
        401: errorResponses.unauthenticated,
        403: errorResponses.accountDisabled,
        409: errorResponse("TwoStepNotReady", "Two-step is already on, or setup wasn't started: `CONFLICT`."),
        429: errorResponses.rateLimited,
        500: errorResponses.internalError,
      },
    },
  },
  "/v1/me/two-step/recovery-codes": {
    post: {
      tags: ["Me"],
      summary: "Make new recovery codes",
      description: "Needs a code from the authenticator app. Replaces every old recovery code, used or not, and emails the owner.",
      ...signedIn,
      requestBody: { required: true, content: { "application/json": { schema: newRecoveryCodesBody } } },
      responses: {
        200: jsonResponse("The new codes, shown once.", recoveryCodesBody),
        400: errorResponse("RecoveryCodesRefused", "`VALIDATION_FAILED` on `code`: malformed, wrong or expired."),
        401: errorResponses.unauthenticated,
        403: errorResponses.accountDisabled,
        409: errorResponse("TwoStepOff", "Two-step verification is off: `CONFLICT`."),
        429: errorResponses.rateLimited,
        500: errorResponses.internalError,
      },
    },
  },
  "/v1/me/two-step/disable": {
    post: {
      tags: ["Me"],
      summary: "Turn off two-step verification",
      description:
        "Needs the password and either a code from the app or a recovery code, for someone who lost the phone. Deletes the secret and the recovery codes, and emails the owner. Staff can't turn it off.",
      ...signedIn,
      requestBody: { required: true, content: { "application/json": { schema: disableTwoStepBody } } },
      responses: {
        204: { description: "Two-step verification is off.", headers: requestIdHeaders },
        400: errorResponse(
          "DisableTwoStepRefused",
          "`VALIDATION_FAILED`: the password is wrong (on `password`), the code or recovery code is wrong (on its field), or both or neither were sent.",
        ),
        401: errorResponses.unauthenticated,
        403: errorResponse("TwoStepRequired", "`ACCOUNT_DISABLED` for a suspended account, or `FORBIDDEN` for staff, who must keep it on."),
        409: errorResponse("TwoStepAlreadyOff", "Two-step verification is off already: `CONFLICT`."),
        429: errorResponses.rateLimited,
        500: errorResponses.internalError,
      },
    },
  },
  "/v1/me/sessions": {
    get: {
      tags: ["Me"],
      summary: "Your signed-in devices",
      description:
        "Every session that can still be used, newest first. `current` marks the device making the request.",
      ...signedIn,
      requestParams: { query: pageQuery },
      responses: {
        200: jsonResponse("A page of signed-in devices.", pageBody(sessionBody)),
        400: errorResponses.validationFailed,
        401: errorResponses.unauthenticated,
        403: errorResponses.accountDisabled,
        500: errorResponses.internalError,
      },
    },
  },
  "/v1/me/sessions/{sessionId}": {
    delete: {
      tags: ["Me"],
      summary: "Sign out one device",
      description:
        "Ends that session: its access and refresh tokens stop working at once. Works for this device too, but `POST /v1/auth/sign-out` also removes the refresh token cookie.",
      ...signedIn,
      requestParams: { path: sessionParams },
      responses: {
        204: { description: "The device is signed out.", headers: requestIdHeaders },
        400: errorResponses.validationFailed,
        401: errorResponses.unauthenticated,
        403: errorResponses.accountDisabled,
        404: errorResponses.notFound,
        500: errorResponses.internalError,
      },
    },
  },
  "/v1/me/change-password": {
    post: {
      tags: ["Me"],
      summary: "Change your password",
      description:
        "Needs the current password. The new one follows the same rules as at sign-up and must differ from the current one. This device stays signed in; every other device is signed out, and the owner gets an email saying the password changed.",
      ...signedIn,
      requestBody: { required: true, content: { "application/json": { schema: changePasswordBody } } },
      responses: {
        204: { description: "The password is changed.", headers: requestIdHeaders },
        400: errorResponse(
          "ChangePasswordRefused",
          "`VALIDATION_FAILED`: the current password is wrong (on `currentPassword`; not a 401, as the session is fine), or the new one breaks a rule (on `newPassword`).",
        ),
        401: errorResponses.unauthenticated,
        403: errorResponses.accountDisabled,
        429: errorResponses.rateLimited,
        500: errorResponses.internalError,
      },
    },
  },
};
