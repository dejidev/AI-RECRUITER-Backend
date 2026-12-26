import { z } from "zod";

const text = z.string().trim().min(1, "is required").max(20_000);
const short = z.string().trim().min(1, "is required").max(200);
// The edit form sends salaries as strings.
const salary = z.preprocess(
  (v) => (v === "" || v === undefined ? null : typeof v === "string" ? Number(v) : v),
  z.number("must be a number").int("must be a whole number").min(0).max(2_000_000_000).nullable(),
);

export const jobSchema = z
  .object({
    jobTitle: short,
    jobDescription: text,
    category: short,
    location: short,
    employmentType: short,
    experienceLevel: short,
    deadline: z.iso.date("must be a date like 2027-01-31").transform((d) => new Date(d)),
    responsibilities: text,
    requirements: text,
    benefits: text,
    salaryMin: salary,
    salaryMax: salary,
    currency: z.string().regex(/^[A-Z]{3}$/, "must be a 3-letter code").optional(),
    isActive: z.boolean().optional(),
  })
  .refine((j) => j.salaryMin === null || j.salaryMax === null || j.salaryMax > j.salaryMin, {
    path: ["salaryMax"],
    message: "must be greater than salaryMin",
  });
