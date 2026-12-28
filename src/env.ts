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

  // Error alerts. Sentry is off unless a DSN is set (Sentry > Project settings > Client Keys).
  SENTRY_DSN: z.url().optional(),
  SENTRY_ENVIRONMENT: z.string().min(1).default("development"),
  // Share of requests traced for performance, 0 to 1. Off by default: errors are what matter,
  // and Sentry's free plan has a small tracing quota.
  SENTRY_TRACES_SAMPLE_RATE: z.coerce.number().min(0).max(1).default(0),
});

/** Adds `storage`, the checked storage settings, so code never reads half a configuration. */
const withStorage = schema.transform((e, ctx) => {
  if (e.STORAGE_DRIVER === "memory") return { ...e, storage: { driver: "memory" as const } };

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
  return { ...e, storage: { driver: "s3" as const, bucket, endpoint, region, accessKeyId, secretAccessKey } };
});

const parsed = withStorage.safeParse(process.env);
if (!parsed.success) {
  console.error(`Invalid environment variables (see .env.example):\n${z.prettifyError(parsed.error)}`);
  process.exit(1);
}

export const env = parsed.data;
