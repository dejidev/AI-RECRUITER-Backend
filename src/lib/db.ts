import { PrismaPg } from "@prisma/adapter-pg";
import { env } from "../env.js";
import { PrismaClient } from "../generated/prisma/client.js";

/**
 * Time limits, so a slow or unreachable database gives an error instead of a request that
 * hangs. Both are generous: on a slow internet connection, connecting took 20 to 45 seconds
 * and a single query sometimes over 20 (measured locally on 28 December 2026). The connect
 * limit matches the one prisma.config.ts gives the Prisma CLI. Next to Neon, in production,
 * connecting takes well under a second, so these limits only end a real outage.
 *
 * The query limit is kept by the app: Neon's connection pooler ignores per-connection
 * settings such as `statement_timeout` (checked 28 December 2026). A query that hits the
 * limit fails at once, and its connection is closed rather than reused, but the database
 * may finish running it.
 */
export const DB_TIME_LIMITS = { connectMs: 60_000, queryMs: 30_000 };

export function createDb(limits = DB_TIME_LIMITS, connectionString = env.DATABASE_URL) {
  return new PrismaClient({
    adapter: new PrismaPg({
      connectionString,
      connectionTimeoutMillis: limits.connectMs,
      query_timeout: limits.queryMs,
    }),
  });
}

export const db = createDb();
