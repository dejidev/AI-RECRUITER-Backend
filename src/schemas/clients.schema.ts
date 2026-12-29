import { z } from "zod";
import { accountParams, optionalText, website } from "./accounts.schema.js";
import { id } from "./common.schema.js";

/*
 * An agency's clients: the companies it hires for.
 */

export const clientParams = accountParams.extend({ clientId: id });

const clientFields = {
  name: z
    .string()
    .trim()
    .min(1, "is required")
    .max(100, "must be 100 characters or fewer")
    .meta({ description: "The client company's name, unique within the agency (in any case)." }),
  website,
  industry: optionalText(100, "Such as Banking or Logistics."),
  about: optionalText(2000, "What the client does, up to 2,000 characters."),
  confidential: z.boolean().meta({
    description: "Listings show \"Confidential client\" instead of the name, website and description.",
  }),
};

export const createClientBody = z
  .strictObject({ ...clientFields, confidential: clientFields.confidential.default(false) })
  .meta({ id: "CreateAgencyClient" });
export type CreateClientInput = z.infer<typeof createClientBody>;

export const updateClientBody = z
  .strictObject({ ...clientFields, name: clientFields.name.optional(), confidential: clientFields.confidential.optional() })
  .meta({ id: "UpdateAgencyClient", description: "Only the fields sent change; `null` clears an optional one." });
export type UpdateClientInput = z.infer<typeof updateClientBody>;

export const clientBody = z
  .strictObject({
    id,
    name: z.string(),
    website: z.string().nullable(),
    industry: z.string().nullable(),
    about: z.string().nullable(),
    confidential: z.boolean(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: "AgencyClient" });

export const clientListBody = z.strictObject({ data: z.array(clientBody).meta({ description: "Every client, by name." }) });
