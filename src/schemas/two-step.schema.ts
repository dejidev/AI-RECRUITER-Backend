import { z } from "zod";

const password = z
  .string()
  .min(1, "is required")
  .max(128, "must be 128 characters or fewer")
  .meta({ format: "password" });

/** A code from the authenticator app. Spaces and dashes are ignored, as some apps show "123 456". */
export const authenticatorCode = z
  .string()
  .max(20, "must be the 6 digits from your authenticator app")
  .transform((s) => s.replace(/[\s-]/g, ""))
  .pipe(z.string().regex(/^\d{6}$/, "must be the 6 digits from your authenticator app"))
  .meta({ description: "The 6-digit code the authenticator app shows now." });

export const recoveryCode = z
  .string()
  .min(1, "is required")
  .max(32, "is too long")
  .meta({ description: "One of the recovery codes, such as `abcde-fgh23`. Case, spaces and dashes don't matter." });

/** For bodies that take an authenticator code or a recovery code: exactly one of them. */
export const oneCode = [
  (b: { code?: string | undefined; recoveryCode?: string | undefined }) => (b.code === undefined) !== (b.recoveryCode === undefined),
  "send either code or recoveryCode",
] as const;

export const twoStepStatusBody = z
  .strictObject({
    enabled: z.boolean(),
    enabledAt: z.iso.datetime().nullable(),
    recoveryCodesLeft: z.number().int().meta({ description: "Unused recovery codes. Suggest making new ones when few are left." }),
  })
  .meta({ id: "TwoStepStatus" });

export const twoStepSetupBody = z.strictObject({
  secret: z.string().meta({ description: "The secret in base32, for typing into the app when the QR code can't be scanned." }),
  otpauthUrl: z.string().meta({ description: "Draw this as a QR code for the authenticator app to scan." }),
});

export const enableTwoStepBody = z.strictObject({ password, code: authenticatorCode });

export const recoveryCodesBody = z
  .strictObject({
    recoveryCodes: z.array(z.string()).meta({
      description: "10 single-use codes, such as `abcde-fgh23`. Show them once and ask the user to keep them safe: they're never shown again.",
    }),
  })
  .meta({ id: "RecoveryCodes" });

export const newRecoveryCodesBody = z.strictObject({ code: authenticatorCode });

export const disableTwoStepBody = z
  .strictObject({ password, code: authenticatorCode.optional(), recoveryCode: recoveryCode.optional() })
  .refine(...oneCode);
