import { z } from "zod";
import { normalizeWebsite } from "../lib/domains.js";
import { email } from "./auth.schema.js";
import { id } from "./common.schema.js";

export const ACCOUNT_KINDS = ["company", "agency", "individual"] as const;
export const ACCOUNT_ROLES = ["owner", "admin", "lead_hiring_manager", "team_member"] as const;
export const COMPANY_SIZES = ["1-10", "11-50", "51-200", "201-500", "501-1000", "1001+"] as const;

export const accountParams = z.object({ accountId: id });

/** Optional text: trimmed, and empty means none. Send null to clear it. */
export const optionalText = (max: number, description: string) =>
  z
    .string()
    .trim()
    .max(max, `must be ${max} characters or fewer`)
    .transform((s) => s || null)
    .nullable()
    .optional()
    .meta({ description });

const accountName = z.string().trim().min(1, "is required").max(100, "must be 100 characters or fewer");

export const website = z
  .string()
  .max(200, "must be 200 characters or fewer")
  .transform((s, ctx) => {
    if (!s.trim()) return null;
    const url = normalizeWebsite(s);
    if (!url || url.length > 200) {
      ctx.addIssue({ code: "custom", message: "must be a website address, such as acme.ng" });
      return z.NEVER;
    }
    return url;
  })
  .nullable()
  .optional()
  .meta({
    description:
      "Such as `acme.ng` or `https://www.acme.ng`. Its domain is used to find the account, unless it's on a shared platform such as Instagram.",
  });

const size = z
  .enum(COMPANY_SIZES)
  .nullable()
  .optional()
  .meta({ description: "How many people work there." });

/** What companies and agencies can set. */
export const organisationFields = {
  name: accountName.meta({ description: "The company's or agency's name." }),
  website,
  industry: optionalText(100, "Such as Banking or Logistics."),
  size,
  location: optionalText(100, "A city or area, such as Lekki, Lagos."),
  about: optionalText(5000, "What the company or agency does, up to 5,000 characters."),
};

/** What an individual hiring for personal needs can set. */
export const individualFields = {
  name: accountName.meta({ description: "A display name. Listings show only the first word of it." }),
  location: optionalText(100, "An area, such as Yaba, Lagos."),
  about: optionalText(500, "A short bio, up to 500 characters."),
};

export const createAccountBody = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("company"), ...organisationFields }),
  z.strictObject({ kind: z.literal("agency"), ...organisationFields }),
  z.strictObject({ kind: z.literal("individual"), ...individualFields }),
]);
export type CreateAccountInput = z.infer<typeof createAccountBody>;

/** Changes to a company's or agency's profile: only the fields sent change; null clears one. */
export const updateOrganisationBody = z
  .strictObject({ ...organisationFields, name: organisationFields.name.optional() })
  .meta({ id: "UpdateHiringAccount", description: "Individuals can set only `name`, `location` and `about` (up to 500 characters)." });

export const updateIndividualBody = z.strictObject({ ...individualFields, name: individualFields.name.optional() });

export type UpdateAccountInput = z.infer<typeof updateOrganisationBody> | z.infer<typeof updateIndividualBody>;

export const accountBody = z
  .strictObject({
    id,
    kind: z.enum(ACCOUNT_KINDS).meta({
      description: "`company`, `agency` (hiring for clients) or `individual` (hiring for personal needs, such as a driver).",
    }),
    name: z.string(),
    slug: z.string().meta({ description: "Its address on the job board: `/employers/{slug}`. Made from the name when the account was created; renaming keeps it." }),
    website: z.string().nullable(),
    domain: z.string().nullable().meta({ description: "From the website; `null` if it has none or it's on a shared platform." }),
    industry: z.string().nullable(),
    size: z.enum(COMPANY_SIZES).nullable(),
    location: z.string().nullable(),
    about: z.string().nullable(),
    logoUrl: z
      .string()
      .nullable()
      .meta({ description: "The logo's address on this API (a path), for `<img>`; it changes when the logo does. `null` without one." }),
    verification: z.enum(["unverified", "domain", "admin"]).meta({
      description:
        "`domain`: an owner or admin proved they get email at the domain. `admin`: checked by staff. A new website ends domain verification.",
    }),
    verifiedAt: z.iso.datetime().nullable().meta({ description: "When it was verified; `null` while unverified." }),
    status: z.enum(["active", "suspended", "blocked", "closed"]),
    createdAt: z.iso.datetime(),
    role: z.enum(ACCOUNT_ROLES).meta({ description: "Your role in the account." }),
  })
  .meta({ id: "HiringAccount" });

export const accountListBody = z.strictObject({ data: z.array(accountBody) });

export const domainVerificationBody = z
  .strictObject({
    email: email.meta({
      description: "An address at exactly the account's domain, such as `hr@acme.ng` for `acme.ng` (not `hr@mail.acme.ng`).",
    }),
  })
  .meta({ id: "DomainVerificationRequest" });

export const domainVerificationResultBody = z
  .discriminatedUnion("status", [
    z.strictObject({
      status: z.literal("verified").meta({ description: "The address was your own, already confirmed: no code needed." }),
      account: accountBody,
    }),
    z.strictObject({
      status: z.literal("code_sent"),
      email: z.string().meta({ description: "Where the code went." }),
      expiresAt: z.iso.datetime().meta({ description: "When the code stops working: 30 minutes after it was sent." }),
    }),
  ])
  .meta({ id: "DomainVerificationResult" });

export const confirmDomainBody = z
  .strictObject({ code: z.string().trim().regex(/^\d{6}$/, "must be the 6 digits from the email").meta({ example: "042917" }) })
  .meta({ id: "DomainVerificationConfirmation" });

export const lookupQuery = z.object({
  q: z
    .string()
    .trim()
    .min(2, "must be at least 2 characters")
    .max(200, "must be 200 characters or fewer")
    .meta({ description: "Part of the name, a website, a domain such as `acme.ng`, or a work email address." }),
});

/** What lookup shows of an account: no more than a job listing would. */
export const accountSummaryBody = z
  .strictObject({
    id,
    kind: z.enum(["company", "agency"]),
    name: z.string(),
    domain: z.string().nullable(),
    location: z.string().nullable(),
    verification: z.enum(["unverified", "domain", "admin"]),
    logoUrl: z.string().nullable(),
  })
  .meta({ id: "HiringAccountSummary" });

export const lookupBody = z.strictObject({ data: z.array(accountSummaryBody) });
