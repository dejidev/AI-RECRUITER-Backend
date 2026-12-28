import { z } from "zod";

const schema = z.object({
  DATABASE_URL: z.string().min(1),
  // The direct (unpooled) URL: used by migrations and the job queue, which need features
  // Neon's connection pooler doesn't support. Without it, DATABASE_URL is taken to be direct.
  DATABASE_URL_UNPOOLED: z.string().min(1).optional(),
  JWT_SECRET: z.string().min(32, "must be at least 32 characters"),
  PORT: z.coerce.number().int().default(8080),
  CORS_ORIGINS: z
    .string()
    .default("http://localhost:5173")
    .transform((s) => s.split(",").map((o) => o.trim()).filter(Boolean)),
  FRONTEND_URL: z.url().transform((s) => s.replace(/\/+$/, "")),
  TRUST_PROXY: z.coerce.number().int().min(0).default(0),
  RATE_LIMIT: z.enum(["on", "off"]).default("on"),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  LOG_FORMAT: z.enum(["json", "pretty"]).default("json"),

  // Where uploaded files go: "s3" for any S3-compatible storage (Cloudflare R2, Neon
  // Object Storage, AWS S3), "memory" for tests. Required, so production can't quietly
  // keep files in memory. The S3 settings use the standard AWS names.
  STORAGE_DRIVER: z.enum(["s3", "memory"]),
  STORAGE_BUCKET: z.string().min(1).optional(),
  AWS_ENDPOINT_URL_S3: z
    .url()
    .transform((s) => s.replace(/\/+$/, ""))
    .optional(),
  AWS_REGION: z.string().min(1).optional(),
  AWS_ACCESS_KEY_ID: z.string().min(1).optional(),
  AWS_SECRET_ACCESS_KEY: z.string().min(1).optional(),

  // How email goes out: "resend" sends it, "log" writes it (links included) to the worker's
  // log for local work, "memory" keeps it for tests. Required, so production can't quietly
  // skip sending. The worker sends; the API only queues.
  EMAIL_DRIVER: z.enum(["resend", "log", "memory"]),
  // The sender, such as "AI Recruiter <hello@your-domain>". Resend only sends from a
  // domain verified in its dashboard.
  EMAIL_FROM: z.string().min(1).optional(),
  RESEND_API_KEY: z.string().min(1).optional(),
  // Only changed by tests, which stand in for Resend with a local server.
  RESEND_BASE_URL: z
    .url()
    .default("https://api.resend.com")
    .transform((s) => s.replace(/\/+$/, "")),

  // New passwords are checked against Have I Been Pwned's list of breached passwords. "off"
  // is for tests, which replace the service with a local one where they need it.
  BREACH_CHECK: z.enum(["on", "off"]).default("on"),
  PWNED_PASSWORDS_URL: z
    .url()
    .default("https://api.pwnedpasswords.com")
    .transform((s) => s.replace(/\/+$/, "")),

  // Error alerts. Sentry is off unless a DSN is set (Sentry > Project settings > Client Keys).
  SENTRY_DSN: z.url().optional(),
  SENTRY_ENVIRONMENT: z.string().min(1).default("development"),
  // Share of requests traced for performance, 0 to 1. Off by default: errors are what matter,
  // and Sentry's free plan has a small tracing quota.
  SENTRY_TRACES_SAMPLE_RATE: z.coerce.number().min(0).max(1).default(0),
});

/** The checked email settings: Resend needs its key and a sender. */
function emailSettings(e: z.infer<typeof schema>, ctx: z.RefinementCtx) {
  if (e.EMAIL_DRIVER !== "resend") {
    return { driver: e.EMAIL_DRIVER, from: e.EMAIL_FROM ?? "AI Recruiter <noreply@example.com>" };
  }
  const { EMAIL_FROM: from, RESEND_API_KEY: apiKey } = e;
  if (!from || !apiKey) {
    for (const [name, value] of Object.entries({ EMAIL_FROM: from, RESEND_API_KEY: apiKey })) {
      if (!value) ctx.addIssue({ code: "custom", path: [name], message: "required when EMAIL_DRIVER=resend" });
    }
    return null;
  }
  return { driver: "resend" as const, from, apiKey, baseUrl: e.RESEND_BASE_URL };
}

/**
 * Adds `storage` and `email`, the checked settings for each, so code never reads half a
 * configuration.
 */
const withServices = schema.transform((e, ctx) => {
  const email = emailSettings(e, ctx);
  if (e.STORAGE_DRIVER === "memory") {
    return email ? { ...e, email, storage: { driver: "memory" as const } } : z.NEVER;
  }

  const settings = {
    STORAGE_BUCKET: e.STORAGE_BUCKET,
    AWS_ENDPOINT_URL_S3: e.AWS_ENDPOINT_URL_S3,
    AWS_REGION: e.AWS_REGION,
    AWS_ACCESS_KEY_ID: e.AWS_ACCESS_KEY_ID,
    AWS_SECRET_ACCESS_KEY: e.AWS_SECRET_ACCESS_KEY,
  };
  const { STORAGE_BUCKET: bucket, AWS_ENDPOINT_URL_S3: endpoint, AWS_REGION: region } = settings;
  const { AWS_ACCESS_KEY_ID: accessKeyId, AWS_SECRET_ACCESS_KEY: secretAccessKey } = settings;
  if (!bucket || !endpoint || !region || !accessKeyId || !secretAccessKey) {
    for (const [name, value] of Object.entries(settings)) {
      if (!value) ctx.addIssue({ code: "custom", path: [name], message: "required when STORAGE_DRIVER=s3" });
    }
    return z.NEVER;
  }
  if (!email) return z.NEVER;
  return { ...e, email, storage: { driver: "s3" as const, bucket, endpoint, region, accessKeyId, secretAccessKey } };
});

const parsed = withServices.safeParse(process.env);
if (!parsed.success) {
  console.error(`Invalid environment variables (see .env.example):\n${z.prettifyError(parsed.error)}`);
  process.exit(1);
}

export const env = parsed.data;
