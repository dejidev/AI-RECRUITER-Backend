import { z } from "zod";
import { ACCOUNT_KINDS, COMPANY_SIZES } from "./accounts.schema.js";
import { id } from "./common.schema.js";
import { EMPLOYMENT_TYPES, jobBody, PAY_PERIODS, SENIORITIES, WORK_ARRANGEMENTS } from "./jobs.schema.js";
import { QUESTION_TYPES } from "./questions.schema.js";

/*
 * The job board as everyone sees it, signed in or not: what a job shows in public, and what it
 * keeps to the hiring team (its lead, team, stages, staff notes and dealbreaker answers).
 */

export const publicJobParams = z.object({ jobId: id });

export const publicEmployerBody = z
  .strictObject({
    slug: z.string().meta({ description: "For the link to the employer's page: `/employers/{slug}`." }),
    name: z.string().meta({ description: "For an individual, their first name only." }),
    kind: z.enum(ACCOUNT_KINDS),
    verified: z.boolean().meta({ description: "Whether the account proved it's who it says: show a badge." }),
    logoUrl: z.string().nullable().meta({ description: "`null` without a logo, and always for individuals." }),
  })
  .meta({ id: "PublicEmployer", description: "Who's hiring." });

export const publicJobBody = jobBody
  .pick({
    id: true,
    title: true,
    category: true,
    employmentType: true,
    workArrangement: true,
    locations: true,
    remoteCountries: true,
    remoteTimeZones: true,
    seniority: true,
    minYearsExperience: true,
    description: true,
    responsibilities: true,
    mustHaves: true,
    niceToHaves: true,
    skills: true,
    educationLevel: true,
    certifications: true,
    languages: true,
    benefits: true,
    deadline: true,
    openings: true,
    coverLetter: true,
    profileInsteadOfCv: true,
    visaSponsorship: true,
    relocationSupport: true,
    applyMode: true,
    externalUrl: true,
    updatedAt: true,
  })
  .extend({
    status: z.enum(["published", "paused"]),
    acceptingApplications: z.boolean().meta({ description: "`false` while the job is paused: show the job, without the apply button." }),
    employer: publicEmployerBody,
    client: z
      .strictObject({ name: z.string().nullable(), confidential: z.boolean() })
      .nullable()
      .meta({ description: "For an agency's job, the company it's for: `name` is `null` when `confidential` (show \"Confidential client\")." }),
    pay: z
      .strictObject({
        min: z.number().int().nullable(),
        max: z.number().int().nullable(),
        currency: z.string(),
        period: z.enum(PAY_PERIODS).nullable(),
      })
      .nullable()
      .meta({ description: "In whole units of the currency. `null` when the employer keeps the pay private or didn't give it." }),
    questions: z
      .array(
        z.strictObject({
          id,
          prompt: z.string(),
          type: z.enum(QUESTION_TYPES),
          required: z.boolean(),
          options: z.array(z.string()).meta({ description: "For choice questions, in order." }),
        }),
      )
      .meta({ description: "The screening questions applicants answer, in order. Which answers are accepted stays with the employer." }),
    publishedAt: z.iso.datetime().meta({ description: "When it went live: \"Posted 3 days ago\"." }),
  })
  .meta({ id: "PublicJob", description: "An open job, as the job board shows it." });

export const publicJobSummaryBody = publicJobBody
  .pick({
    id: true,
    title: true,
    employer: true,
    client: true,
    category: true,
    employmentType: true,
    workArrangement: true,
    locations: true,
    seniority: true,
    pay: true,
    deadline: true,
    publishedAt: true,
  })
  .meta({ id: "PublicJobSummary", description: "An open job in a list. `GET /v1/jobs/{jobId}` for the whole job." });

export const employerParams = z.object({
  slug: z
    .string()
    .max(60)
    .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "must be an employer's address, such as paystack")
    .meta({ description: "From the employer's `slug`." }),
});

export const EMPLOYER_PAGE_JOBS = 20;

export const employerPageBody = publicEmployerBody
  .extend({
    website: z.string().nullable(),
    industry: z.string().nullable(),
    size: z.enum(COMPANY_SIZES).nullable(),
    location: z.string().nullable().meta({ description: "Where it is, as the employer wrote it. For an individual, their area." }),
    about: z.string().nullable(),
    openJobs: z.int().meta({ description: "How many jobs it has live on the board. Private jobs aren't listed." }),
    jobs: z.array(publicJobSummaryBody).meta({
      description: `Its newest live jobs, up to ${EMPLOYER_PAGE_JOBS}. Search with \`employer={slug}\` for the rest.`,
    }),
  })
  .meta({ id: "EmployerPage", description: "An employer's public page. Individuals show only their first name, their area and their jobs." });

export const SEARCH_PAGE_SIZE = 20;
export const MAX_SEARCH_PAGE_SIZE = 50;
/** Deeper pages cost the database more and help no one: past this, narrow the search. */
export const MAX_SEARCH_PAGE = 500;
export const POSTED_WITHIN_DAYS = ["1", "3", "7", "14", "30"] as const;
export const SEARCH_ORDERS = ["relevance", "newest"] as const;

/** A filter taking one value or several, with the parameter repeated: `?seniority=mid&seniority=senior`. */
function several<const Values extends readonly [string, ...string[]]>(values: Values, description: string) {
  // Express gives a repeated parameter as a list, and a single one as a string.
  return z
    .preprocess((value) => (typeof value === "string" ? [value] : value), z.array(z.enum(values)).max(values.length))
    .optional()
    .meta({ description: `${description} Repeat the parameter for several: any of them matches.` });
}

export const jobSearchQuery = z.object({
  q: z
    .string()
    .trim()
    .max(200)
    .optional()
    .transform((q) => q || undefined)
    .meta({
      description:
        'Keywords, in the title (counted most), skills, description and the rest. English word forms match ("developers" finds "developer"), and every word must be there; `"exact phrase"`, `or` and `-left-out` work as in web search. Common words such as "the" are skipped.',
    }),
  category: z.string().max(60).optional().meta({ description: "A category id from `GET /v1/meta/categories`, such as `software-development`." }),
  location: z.string().max(60).optional().meta({
    description:
      "A state or city id from `GET /v1/meta/locations`. A state includes its cities: `NG-LA` finds jobs in Lagos and in Ikeja. Jobs without a location (most remote ones) don't match.",
  }),
  workArrangement: several(WORK_ARRANGEMENTS, "`on_site`, `remote` or `hybrid`."),
  employmentType: several(EMPLOYMENT_TYPES, "Full time, part time, contract and so on."),
  seniority: several(SENIORITIES, "How senior the job is."),
  verifiedOnly: z
    .enum(["true", "false"])
    .optional()
    .transform((only) => only === "true")
    .meta({ description: "`true` for jobs from employers that proved who they are only." }),
  postedWithin: z
    .enum(POSTED_WITHIN_DAYS)
    .optional()
    .transform((days) => (days === undefined ? undefined : Number(days)))
    .meta({ description: "Jobs that went live in the last 1, 3, 7, 14 or 30 days." }),
  payFrom: z.coerce.number().int().min(1).max(1_000_000_000).optional().meta({
    description:
      "In naira a month. Only jobs that show their pay, in naira a month, whose top figure (or only figure) is at least this much. Jobs paid by the hour, day, week or year, or in other currencies, don't match yet.",
  }),
  employer: employerParams.shape.slug.optional().meta({ description: "An employer's `slug`: only its jobs." }),
  sort: z.enum(SEARCH_ORDERS).optional().meta({
    description: "`relevance` (best match first; the default with keywords) or `newest` (by when they went live; the default without).",
  }),
  page: z.coerce.number().int().min(1).max(MAX_SEARCH_PAGE).default(1).meta({ description: `The page, from 1 to ${MAX_SEARCH_PAGE}.` }),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(MAX_SEARCH_PAGE_SIZE)
    .default(SEARCH_PAGE_SIZE)
    .meta({ description: `Jobs a page, from 1 to ${MAX_SEARCH_PAGE_SIZE}.` }),
});
export type JobSearchQuery = z.infer<typeof jobSearchQuery>;

export const jobSearchBody = z
  .strictObject({
    data: z.array(publicJobSummaryBody),
    total: z.int().meta({ description: 'How many jobs match, on every page: "1,234 jobs".' }),
    page: z.int(),
    limit: z.int(),
    pages: z.int().meta({ description: "How many pages there are: `0` when nothing matches." }),
  })
  .meta({ id: "JobSearchResults", description: "A page of open jobs." });
