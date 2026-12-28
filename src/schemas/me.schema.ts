import { z } from "zod";
import type { User } from "../generated/prisma/client.js";
import { id } from "./common.schema.js";

/** A person's name, trimmed. */
export const name = z
  .string()
  .trim()
  .min(1, "is required")
  .max(100, "must be 100 characters or fewer")
  .meta({ example: "Ada Obi" });

/** A phone number in international format: a plus sign, then 8 to 15 digits. */
export const phone = z
  .string()
  .regex(/^\+[1-9][0-9]{7,14}$/, "must be in international format, such as +2348012345678")
  .meta({ example: "+2348012345678" });

/** The signed-in user, as GET /v1/me and sign-in return it. */
export const meBody = z
  .strictObject({
    id,
    email: z.email(),
    emailVerified: z.boolean().meta({ description: "Whether the address was confirmed through an emailed link." }),
    name: z.string(),
    phone: z.string().nullable(),
    kind: z.enum(["member", "staff"]).meta({
      description: "`member` for everyone who signs up; `staff` for platform staff.",
    }),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: "Me" });

/** The fields of meBody, from a User row. Never sends the password hash or the status. */
export function meView(user: User): z.input<typeof meBody> {
  return {
    id: user.id,
    email: user.email,
    emailVerified: user.emailVerifiedAt !== null,
    name: user.name,
    phone: user.phone,
    kind: user.kind,
    createdAt: user.createdAt.toISOString(),
  };
}

/** PATCH /v1/me: the fields a user can change here. Email and password have their own steps. */
export const updateMeBody = z
  .strictObject({
    name: name.optional(),
    phone: phone.nullable().optional().meta({ description: "`null` removes the phone number." }),
  })
  .refine((b) => b.name !== undefined || b.phone !== undefined, "send name, phone or both");
