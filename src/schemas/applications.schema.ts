import { z } from "zod";
import { ApplicationStatus } from "../generated/prisma/client.js";

export const idParam = z.coerce.number().int().positive().max(2_147_483_647);

export const updateSchema = z.object({
  status: z.enum(ApplicationStatus),
  notes: z.string().max(10_000).nullable().optional(),
});
