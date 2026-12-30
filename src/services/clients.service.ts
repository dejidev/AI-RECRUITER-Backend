import { Prisma, type AgencyClient } from "../generated/prisma/client.js";
import { db } from "../lib/db.js";
import { HttpError } from "../lib/http.js";
import type { AccountAccess } from "../middleware/account.js";
import type { CreateClientInput, UpdateClientInput } from "../schemas/clients.schema.js";

/*
 * An agency's clients: the companies it hires for. A job names one or none, and listings show
 * its name or "Confidential client". A client that jobs name can't be deleted.
 */

export const MAX_CLIENTS = 500;

export function clientView(client: AgencyClient) {
  return {
    id: client.id,
    name: client.name,
    website: client.website,
    industry: client.industry,
    about: client.about,
    confidential: client.confidential,
    createdAt: client.createdAt.toISOString(),
    updatedAt: client.updatedAt.toISOString(),
  };
}

function agencyOnly(access: AccountAccess) {
  if (access.account.kind !== "agency") throw new HttpError(409, "Only agencies have clients");
}

/** A unique-name violation (the index ignores case) as a 409. */
function nameTaken(err: unknown): never {
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
    throw new HttpError(409, "The agency has a client with this name already");
  }
  throw err;
}

/** Every client, by name. At most 500, so there's no paging. */
export async function listClients(access: AccountAccess) {
  agencyOnly(access);
  const rows = await db.agencyClient.findMany({ where: { accountId: access.account.id }, orderBy: [{ name: "asc" }, { id: "asc" }] });
  return { data: rows.map(clientView) };
}

export async function createClient(access: AccountAccess, input: CreateClientInput) {
  agencyOnly(access);
  const count = await db.agencyClient.count({ where: { accountId: access.account.id } });
  if (count >= MAX_CLIENTS) throw new HttpError(409, `An agency can have at most ${MAX_CLIENTS} clients: delete some first`);
  try {
    return clientView(await db.agencyClient.create({ data: { ...input, accountId: access.account.id } }));
  } catch (err) {
    nameTaken(err);
  }
}

async function findClient(access: AccountAccess, clientId: string) {
  agencyOnly(access);
  const client = await db.agencyClient.findFirst({ where: { id: clientId, accountId: access.account.id } });
  if (!client) throw new HttpError(404, "Client not found");
  return client;
}

export async function updateClient(access: AccountAccess, clientId: string, input: UpdateClientInput) {
  const client = await findClient(access, clientId);
  try {
    return clientView(await db.agencyClient.update({ where: { id: client.id }, data: input }));
  } catch (err) {
    nameTaken(err);
  }
}

export async function deleteClient(access: AccountAccess, clientId: string) {
  const client = await findClient(access, clientId);
  const inUse = (jobs: number) =>
    new HttpError(409, `${jobs === 1 ? "A job names" : `${jobs} jobs name`} this client: give ${jobs === 1 ? "it" : "them"} another client, or none, first`);
  const jobs = await db.job.count({ where: { clientId: client.id } });
  if (jobs > 0) throw inUse(jobs);
  try {
    await db.agencyClient.delete({ where: { id: client.id } });
  } catch (err) {
    // A job named it in the meantime: the database refuses.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2003") throw inUse(1);
    throw err;
  }
}
