import { existsSync } from "node:fs";
import { defineConfig } from "prisma/config";

// Prisma does not read .env itself, so load it here. Skip it entirely when the
// caller already chose a database (e.g. `npm test` loads .env.test): otherwise
// .env would fill in DATABASE_URL_UNPOOLED and send migrations to the wrong database.
if (!process.env.DATABASE_URL && existsSync(".env")) process.loadEnvFile(".env");

// Connecting to Neon can take 10+ seconds on a slow internet connection or while a
// suspended database wakes up. Prisma gives up after 5 seconds by default (error P1001),
// so allow 60, unless the URL already sets its own connect_timeout.
function withConnectTimeout(url: string | undefined): string {
  if (!url) return "";
  const parsed = new URL(url);
  if (!parsed.searchParams.has("connect_timeout")) parsed.searchParams.set("connect_timeout", "60");
  return parsed.toString();
}

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: { path: "prisma/migrations" },
  // The CLI (migrations, studio) needs a direct connection: Neon's pooled URL goes
  // through PgBouncer, which breaks Prisma Migrate. The app itself uses the pooled
  // DATABASE_URL (src/lib/db.ts). Without an unpooled URL, DATABASE_URL is taken to be
  // direct already. Empty is fine for `prisma generate`, which never connects.
  datasource: { url: withConnectTimeout(process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL) },
});
