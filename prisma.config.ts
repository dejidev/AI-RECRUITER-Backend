import { existsSync } from "node:fs";
import { defineConfig } from "prisma/config";

// Prisma does not read .env itself, so load it here. Skip it entirely when the
// caller already chose a database (e.g. `npm test` loads .env.test): otherwise
// .env would fill in DATABASE_URL_UNPOOLED and send migrations to the wrong database.
if (!process.env.DATABASE_URL && existsSync(".env")) process.loadEnvFile(".env");

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: { path: "prisma/migrations" },
  // The CLI (migrations, studio) needs a direct connection: Neon's pooled URL goes
  // through PgBouncer, which breaks Prisma Migrate. The app itself uses the pooled
  // DATABASE_URL (src/lib/db.ts). Without an unpooled URL (local Docker, tests),
  // DATABASE_URL is already direct. Empty is fine for `prisma generate`, which never connects.
  datasource: { url: process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL || "" },
});
