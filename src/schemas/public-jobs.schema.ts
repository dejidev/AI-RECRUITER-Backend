import { z } from "zod";
import { ACCOUNT_KINDS, COMPANY_SIZES } from "./accounts.schema.js";
import { id } from "./common.schema.js";
import { jobBody, PAY_PERIODS } from "./jobs.schema.js";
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
    openJobs: z.int().meta({ description: "How many jobs it has live." }),
    jobs: z.array(publicJobSummaryBody).meta({
      description: `Its newest live jobs, up to ${EMPLOYER_PAGE_JOBS}. Search with \`employer={slug}\` for the rest (milestone 20, task 3).`,
    }),
  })
  .meta({ id: "EmployerPage", description: "An employer's public page. Individuals show only their first name, their area and their jobs." });
