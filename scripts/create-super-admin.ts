// Creates a super admin: a staff account with every permission, who then makes the other
// staff. Run it on a machine that can reach the database, with that database's URL in
// DATABASE_URL (a value set in the shell wins over .env):
//
//   npm run staff:super-admin -- ada@example.com "Ada Obi"
//
// It asks for the password twice without showing it (or reads two lines piped in). The
// new super admin then signs in and turns on two-step verification: staff tools stay
// closed until they do.

import { text } from "node:stream/consumers";
import { ZodError } from "zod";
import { db } from "../src/lib/db.js";
import { HttpError } from "../src/lib/http.js";
import { createSuperAdmin } from "../src/services/super-admin.service.js";

/** A problem to report in one line, without a stack trace. */
class Stop extends Error {}

/** Reads a line typed at the terminal without echoing it. */
function askHidden(question: string): Promise<string> {
  const stdin = process.stdin;
  process.stdout.write(question);
  stdin.setRawMode(true);
  stdin.setEncoding("utf8");
  stdin.resume();
  return new Promise((resolve, reject) => {
    const typed: string[] = [];
    const finish = (then: () => void) => {
      stdin.off("data", onData);
      stdin.setRawMode(false);
      stdin.pause();
      process.stdout.write("\n");
      then();
    };
    const onData = (chunk: string) => {
      for (const ch of chunk) {
        if (ch === "\r" || ch === "\n") return finish(() => resolve(typed.join("")));
        if (ch === "\u0003") return finish(() => reject(new Stop("Cancelled.")));
        if (ch === "\u007f" || ch === "\b") typed.pop();
        else if (ch >= " ") typed.push(ch);
      }
    };
    stdin.on("data", onData);
  });
}

async function askPasswordTwice(): Promise<string> {
  let first: string, second: string;
  if (process.stdin.isTTY) {
    first = await askHidden("Password: ");
    second = await askHidden("Password again: ");
  } else {
    [first = "", second = ""] = (await text(process.stdin)).split(/\r?\n/);
  }
  if (first !== second) throw new Stop("The passwords don't match.");
  return first;
}

const [email, ...nameWords] = process.argv.slice(2);
const name = nameWords.join(" ");
try {
  if (!email || !name) throw new Stop('Usage: npm run staff:super-admin -- <email> "<full name>"');
  const user = await createSuperAdmin({ email, name, password: await askPasswordTwice() });
  console.log(`Created the super admin ${user.email}. Sign in, then turn on two-step verification: staff tools stay closed until you do.`);
} catch (err) {
  process.exitCode = 1;
  if (err instanceof Stop || err instanceof HttpError) console.error(err.message);
  else if (err instanceof ZodError) console.error(err.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("\n"));
  else throw err;
} finally {
  await db.$disconnect();
}
