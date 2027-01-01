import { z } from "zod";
import { pageBody, pageQuery } from "../lib/pagination.js";
import { accountParams } from "./accounts.schema.js";
import { id } from "./common.schema.js";

/*
 * Jobs. Everything but the title is optional in a draft, so a long form can be saved half
 * done; publishing (milestone 19) checks the rest. Rules that involve two fields, or other
 * records, are in services/jobs.service.ts.
 */

export const JOB_STATUSES = ["draft", "pending_review", "published", "paused", "closed", "expired"] as const;
export const JOB_CLOSE_REASONS = ["filled", "cancelled"] as const;
export const EMPLOYMENT_TYPES = ["full_time", "part_time", "contract", "internship", "temporary"] as const;
export const WORK_ARRANGEMENTS = ["on_site", "remote", "hybrid"] as const;
export const SENIORITIES = ["intern", "entry", "mid", "senior", "lead", "manager", "director", "executive"] as const;
export const EDUCATION_LEVELS = ["none", "secondary", "vocational", "diploma", "bachelors", "masters", "doctorate"] as const;
export const PAY_PERIODS = ["hour", "day", "week", "month", "year"] as const;
export const APPLY_MODES = ["on_platform", "external", "private"] as const;
export const COVER_LETTER_OPTIONS = ["not_asked", "optional", "required"] as const;

export const MAX_JOB_LOCATIONS = 10;
export const MAX_PAY = 1_000_000_000;

export const jobParams = accountParams.extend({ jobId: id });

export const closeJobBody = z
  .strictObject({
    reason: z.enum(JOB_CLOSE_REASONS).meta({ description: "`filled`: someone was hired. `cancelled`: no one will be." }),
  })
  .meta({ id: "CloseJob" });

const lagosDate = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Lagos" });

/** A day in Nigeria (West Africa Time), as YYYY-MM-DD. Deadlines are Nigerian dates. */
export function dateInLagos(when = new Date()): string {
  return lagosDate.format(when);
}

const timeZones = new Set([...Intl.supportedValuesOf("timeZone"), "UTC"]);
const currencies = new Set(Intl.supportedValuesOf("currency"));
const regionNames = new Intl.DisplayNames(["en"], { type: "region", fallback: "none" });
// Region codes with names that aren't countries.
const NOT_COUNTRIES = new Set(["ZZ", "EU", "EZ", "UN", "QO", "XA", "XB"]);

const isCountry = (code: string) => /^[A-Z]{2}$/.test(code) && !NOT_COUNTRIES.has(code) && regionNames.of(code) !== undefined;

/** A list of short texts, each trimmed and not empty; optionally unique in any case. */
const textList = (maxItems: number, maxLength: number, description: string, unique = false) =>
  z
    .array(z.string().trim().min(1, "can't be empty").max(maxLength, `must be ${maxLength} characters or fewer`))
    .max(maxItems, `must have ${maxItems} items or fewer`)
    .superRefine((items, ctx) => {
      if (unique) addRepeats(items, ctx);
    })
    .optional()
    .meta({ description });

function addRepeats(items: string[], ctx: z.RefinementCtx) {
  const seen = new Set<string>();
  items.forEach((item, i) => {
    const key = item.toLowerCase();
    if (seen.has(key)) ctx.addIssue({ code: "custom", path: [i], message: "is listed twice" });
    seen.add(key);
  });
}

const externalUrl = z
  .string()
  .trim()
  .max(500, "must be 500 characters or fewer")
  .transform((s, ctx) => {
    if (!s) return null;
    let url: URL | undefined;
    try {
      url = new URL(s);
    } catch {
      url = undefined;
    }
    if (!url || url.protocol !== "https:" || !url.hostname.includes(".") || url.href.length > 500) {
      ctx.addIssue({ code: "custom", message: "must be an https:// address, such as https://careers.acme.ng/jobs/123" });
      return z.NEVER;
    }
    return url.href;
  })
  .nullable()
  .optional()
  .meta({ description: "Where to apply, for `applyMode` `external` only: an `https://` address." });

const pay = (description: string) =>
  z
    .number()
    .int("must be a whole number")
    .min(0, "can't be negative")
    .max(MAX_PAY, "is too large")
    .nullable()
    .optional()
    .meta({ description });

/** Every field a job has. Optional: what's left out keeps its default (creating) or stays as it is (editing). */
const jobFields = {
  title: z.string().trim().min(1, "is required").max(120, "must be 120 characters or fewer"),
  leadId: id.optional().meta({
    description:
      "The membership id of who runs the job; you if left out. The owner and admins may name a lead hiring manager; lead hiring managers lead their own jobs.",
  }),
  clientId: id.nullable().optional().meta({ description: "For an agency: one of its clients, or `null` for none." }),
  categoryId: z.string().max(60).nullable().optional().meta({ description: "From `GET /v1/meta/categories`." }),
  employmentType: z.enum(EMPLOYMENT_TYPES).nullable().optional(),
  workArrangement: z.enum(WORK_ARRANGEMENTS).nullable().optional(),
  locationIds: z
    .array(z.string().max(60))
    .max(MAX_JOB_LOCATIONS, `must have ${MAX_JOB_LOCATIONS} items or fewer`)
    .superRefine(addRepeats)
    .optional()
    .meta({ description: `Up to ${MAX_JOB_LOCATIONS} states or cities from \`GET /v1/meta/locations\`, such as \`NG-LA\` or \`NG-LA-ikeja\`.` }),
  remoteCountries: z
    .array(z.string().trim().toUpperCase().refine(isCountry, "must be a country code, such as NG"))
    .max(50, "must have 50 items or fewer")
    .superRefine(addRepeats)
    .optional()
    .meta({ description: "For remote and hybrid jobs: the countries people may work from (ISO 3166-1 alpha-2, such as `NG`). Empty means anywhere." }),
  remoteTimeZones: z
    .array(z.string().trim().refine((tz) => timeZones.has(tz), "must be a time zone, such as Africa/Lagos"))
    .max(10, "must have 10 items or fewer")
    .superRefine(addRepeats)
    .optional()
    .meta({ description: "For remote and hybrid jobs: the time zones people should work in (IANA names, such as `Africa/Lagos`). Empty means any." }),
  seniority: z.enum(SENIORITIES).nullable().optional(),
  minYearsExperience: z.number().int("must be a whole number").min(0).max(50).nullable().optional(),
  description: z
    .string()
    .trim()
    .max(10_000, "must be 10,000 characters or fewer")
    .transform((s) => s.replace(/\r\n?/g, "\n") || null)
    .nullable()
    .optional()
    .meta({ description: "The overview, as plain text: line breaks are kept. Up to 10,000 characters." }),
  responsibilities: textList(30, 300, "What the job involves: up to 30 points of up to 300 characters."),
  mustHaves: textList(20, 300, "Requirements applicants must meet; AI screening weighs these most. Up to 20 of up to 300 characters."),
  niceToHaves: textList(20, 300, "Requirements that help but aren't needed. Up to 20 of up to 300 characters."),
  skills: textList(30, 50, "Up to 30 tags, unique in any case. Any name is allowed; `GET /v1/meta/skills` suggests some.", true),
  educationLevel: z.enum(EDUCATION_LEVELS).nullable().optional().meta({
    description: "The least education asked for: `secondary` is SSCE, WAEC or NECO; `diploma` OND or NCE; `bachelors` BSc, BA or HND.",
  }),
  certifications: textList(20, 100, "Such as ICAN or COREN. Up to 20, unique in any case.", true),
  languages: textList(10, 50, "Such as English or Hausa. Up to 10, unique in any case.", true),
  payMin: pay("Whole units of `currency` per `payPeriod`, such as 250000."),
  payMax: pay("Whole units of `currency` per `payPeriod`; at least `payMin`."),
  currency: z
    .string()
    .trim()
    .toUpperCase()
    .refine((code) => currencies.has(code), "must be a currency code, such as NGN or USD")
    .optional()
    .meta({ description: "ISO 4217; `NGN` unless set." }),
  payPeriod: z.enum(PAY_PERIODS).nullable().optional(),
  showPay: z.boolean().optional().meta({ description: "Whether listings show the pay; `true` unless set." }),
  benefits: textList(20, 100, "Such as HMO or Pension. Up to 20, unique in any case.", true),
  deadline: z
    .iso.date("must be a date, such as 2027-01-31")
    .refine((day) => day >= dateInLagos(), "can't be in the past")
    .refine((day) => day <= dateInLagos(new Date(Date.now() + 366 * 86_400_000)), "must be within a year")
    .nullable()
    .optional()
    .meta({ description: "The last day to apply, in Nigeria (YYYY-MM-DD): from today to a year ahead." }),
  openings: z.number().int("must be a whole number").min(1).max(1000).optional().meta({ description: "How many people to hire; 1 unless set." }),
  coverLetter: z.enum(COVER_LETTER_OPTIONS).optional().meta({ description: "`optional` unless set." }),
  profileInsteadOfCv: z.boolean().optional().meta({ description: "Whether seekers may apply with their profile instead of a CV file; `true` unless set." }),
  visaSponsorship: z.boolean().optional(),
  relocationSupport: z.boolean().optional(),
  applyMode: z.enum(APPLY_MODES).optional().meta({
    description: "`on_platform` (applications come into the pipeline; the default), `external` (apply on another site) or `private` (not listed).",
  }),
  externalUrl,
};

export const createJobBody = z.strictObject(jobFields).meta({
  id: "CreateJob",
  description: "Only the title is required: a draft can be saved half done.",
});
export type CreateJobInput = z.infer<typeof createJobBody>;

export const updateJobBody = z.strictObject({ ...jobFields, title: jobFields.title.optional() }).meta({
  id: "UpdateJob",
  description:
    "Only the fields sent change. `null` clears an optional field, and a list replaces the old one (`[]` empties it). Changing `workArrangement` to `on_site` clears the remote limits, and changing `applyMode` from `external` clears `externalUrl`, unless they're sent too.",
});
export type UpdateJobInput = z.infer<typeof updateJobBody>;

export const jobListQuery = pageQuery.extend({
  status: z.enum(JOB_STATUSES).optional().meta({ description: "Only jobs in this state." }),
  leadId: id.optional().meta({ description: "Only jobs this member leads (a membership id)." }),
  clientId: id.optional().meta({ description: "Only an agency's jobs for this client." }),
});
export type JobListQuery = z.infer<typeof jobListQuery>;

const nameRef = z.strictObject({ id: z.string(), name: z.string() });

export const jobBody = z
  .strictObject({
    id,
    status: z.enum(JOB_STATUSES),
    title: z.string(),
    lead: z.strictObject({ memberId: id, name: z.string() }).meta({ description: "Who runs the job." }),
    canEdit: z.boolean().meta({
      description: "Whether the caller may change the job, its stages, questions and team: the owner and admins, and its lead. People on its team only see it.",
    }),
    client: z
      .strictObject({ id, name: z.string(), confidential: z.boolean() })
      .nullable()
      .meta({ description: "For an agency's job: the client. Listings show \"Confidential client\" when `confidential`." }),
    category: nameRef.nullable(),
    employmentType: z.enum(EMPLOYMENT_TYPES).nullable(),
    workArrangement: z.enum(WORK_ARRANGEMENTS).nullable(),
    locations: z
      .array(
        z.strictObject({
          id: z.string(),
          name: z.string(),
          state: nameRef.nullable().meta({ description: "For a city, its state; `null` when the location is a state." }),
        }),
      )
      .meta({ description: "By state, then city." }),
    remoteCountries: z.array(z.string()),
    remoteTimeZones: z.array(z.string()),
    seniority: z.enum(SENIORITIES).nullable(),
    minYearsExperience: z.number().int().nullable(),
    description: z.string().nullable(),
    responsibilities: z.array(z.string()),
    mustHaves: z.array(z.string()),
    niceToHaves: z.array(z.string()),
    skills: z.array(z.string()),
    educationLevel: z.enum(EDUCATION_LEVELS).nullable(),
    certifications: z.array(z.string()),
    languages: z.array(z.string()),
    payMin: z.number().int().nullable(),
    payMax: z.number().int().nullable(),
    currency: z.string(),
    payPeriod: z.enum(PAY_PERIODS).nullable(),
    showPay: z.boolean(),
    benefits: z.array(z.string()),
    deadline: z.iso.date().nullable(),
    openings: z.number().int(),
    coverLetter: z.enum(COVER_LETTER_OPTIONS),
    profileInsteadOfCv: z.boolean(),
    visaSponsorship: z.boolean(),
    relocationSupport: z.boolean(),
    applyMode: z.enum(APPLY_MODES),
    externalUrl: z.string().nullable(),
    publishedAt: z.iso.datetime().nullable().meta({ description: "When it first went live; `null` until then." }),
    reviewNote: z.string().nullable().meta({
      description: "Why staff sent the job back to draft, for the poster to fix before publishing again. `null` otherwise.",
    }),
    closedAt: z.iso.datetime().nullable().meta({ description: "When it closed or expired; `null` before." }),
    closeReason: z.enum(JOB_CLOSE_REASONS).nullable().meta({ description: "Why it closed: `filled` or `cancelled`. `null` unless closed." }),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: "Job" });

export const jobSummaryBody = jobBody
  .pick({
    id: true,
    status: true,
    title: true,
    lead: true,
    canEdit: true,
    client: true,
    category: true,
    employmentType: true,
    workArrangement: true,
    locations: true,
    deadline: true,
    openings: true,
    applyMode: true,
    publishedAt: true,
    createdAt: true,
    updatedAt: true,
  })
  .meta({ id: "JobSummary", description: "What a list of jobs shows. `GET` one job for every field." });

export const jobListBody = pageBody(jobSummaryBody);
