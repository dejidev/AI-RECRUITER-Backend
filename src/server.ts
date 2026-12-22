import { app } from "./app.js";
import { env } from "./env.js";
import { db } from "./lib/db.js";

const server = app.listen(env.PORT, (err) => {
  if (err) {
    console.error(`Could not start on port ${env.PORT}:`, err.message);
    process.exit(1);
  }
  console.log(`API listening on http://localhost:${env.PORT}/interface`);
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => server.close(() => void db.$disconnect()));
}
