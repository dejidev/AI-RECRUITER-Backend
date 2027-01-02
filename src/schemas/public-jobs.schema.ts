import { z } from "zod";
import { ACCOUNT_KINDS } from "./accounts.schema.js";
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
