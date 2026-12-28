import type { User } from "../generated/prisma/client.js";
import { db } from "../lib/db.js";

/** Changes the user's name or phone number. A field left out stays as it is. */
export function updateMe(userId: string, changes: { name?: string; phone?: string | null }): Promise<User> {
  return db.user.update({ where: { id: userId }, data: changes });
}
