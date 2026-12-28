import { z } from "zod";
import { env } from "../env.js";
import { HttpError } from "./http.js";
import { logger } from "./logger.js";

/*
 * CAPTCHA with Cloudflare Turnstile
 * (https://developers.cloudflare.com/turnstile/get-started/server-side-validation/). The
 * browser solves the widget on the form and sends its token with the request; the server
 * asks Cloudflare whether the token is genuine. A token can be checked once, within 5
 * minutes.
 */

export type CaptchaResult = "passed" | "failed" | "unavailable";

export interface CaptchaChecker {
  check(token: string, ip: string | undefined): Promise<CaptchaResult>;
}

const siteverifyAnswer = z.object({
  success: z.boolean(),
  "error-codes": z.array(z.string()).optional(),
});

/** Codes that mean the fault is ours or Cloudflare's, not the person's. */
const NOT_THEIR_FAULT = new Set(["missing-input-secret", "invalid-input-secret", "internal-error"]);

export function turnstile(settings: { secretKey: string; verifyUrl: string }, timeoutMs = 5_000): CaptchaChecker {
  return {
    async check(token, ip) {
      const form = new URLSearchParams({ secret: settings.secretKey, response: token });
      if (ip) form.set("remoteip", ip);
      try {
        const res = await fetch(settings.verifyUrl, { method: "POST", body: form, signal: AbortSignal.timeout(timeoutMs) });
        const answer = siteverifyAnswer.safeParse(await res.json().catch(() => null));
        if (!res.ok || !answer.success) return "unavailable";
        if (answer.data.success) return "passed";
        const codes = answer.data["error-codes"] ?? [];
        if (codes.some((c) => NOT_THEIR_FAULT.has(c))) {
          logger.error({ codes }, "Turnstile refused to check a CAPTCHA: is TURNSTILE_SECRET_KEY right?");
          return "unavailable";
        }
        return "failed";
      } catch {
        return "unavailable";
      }
    },
  };
}

/** The checker the app uses: Turnstile, or none when CAPTCHA_DRIVER=off. */
export const captchaChecker: CaptchaChecker | null = env.captcha.driver === "turnstile" ? turnstile(env.captcha) : null;

if (!captchaChecker) {
  logger.warn("CAPTCHA_DRIVER=off: sign-up and forgot-password accept requests without a CAPTCHA");
}

/**
 * Throws unless the CAPTCHA token is genuine. If Cloudflare can't be reached the request is
 * refused too: the CAPTCHA is there to stop abuse, so it fails closed.
 */
export async function requireCaptcha(token: string | undefined, ip: string | undefined): Promise<void> {
  if (!captchaChecker) return;
  if (!token) {
    throw new HttpError(400, "captchaToken: is required. Complete the CAPTCHA, then try again", {
      code: "CAPTCHA_FAILED",
      details: [{ field: "captchaToken", message: "is required" }],
    });
  }
  const result = await captchaChecker.check(token, ip);
  if (result === "failed") {
    throw new HttpError(400, "The CAPTCHA check failed. Please try it again", {
      code: "CAPTCHA_FAILED",
      details: [{ field: "captchaToken", message: "is invalid, used or expired" }],
    });
  }
  if (result === "unavailable") {
    throw new HttpError(503, "The CAPTCHA can't be checked right now. Please try again in a minute", {
      code: "SERVICE_UNAVAILABLE",
    });
  }
}
