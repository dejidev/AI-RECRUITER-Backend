/*
 * `npm test` runs this first, before migrations or tests touch a database. Both may only
 * run against a database whose name ends in `_test`, so a wrong setting can never reach
 * the dev or production data. It checks both URLs, because migrations use
 * DATABASE_URL_UNPOOLED when it is set. Only database names are printed, never URLs.
 */

function refuse(message: string): never {
  console.error(`Refusing to run the tests: ${message}`);
  process.exit(1);
}

if (!process.env.DATABASE_URL) {
  refuse("DATABASE_URL is not set. Fill in .env.test (see .env.test.example), or set it in CI.");
}

for (const name of ["DATABASE_URL", "DATABASE_URL_UNPOOLED"]) {
  const value = process.env[name];
  if (!value) continue;

  let database: string;
  try {
    database = decodeURIComponent(new URL(value).pathname.slice(1));
  } catch {
    refuse(`${name} is not a valid URL.`);
  }
  if (!database.endsWith("_test")) {
    refuse(`${name} points at the database "${database}". Tests only run on a database whose name ends in _test.`);
  }
}
