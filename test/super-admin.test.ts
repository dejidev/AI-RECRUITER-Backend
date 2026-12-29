import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { after, test } from "node:test";
import { ZodError } from "zod";
import { db } from "../src/lib/db.js";
import { HttpError } from "../src/lib/http.js";
import { verifyPassword } from "../src/lib/password.js";
import { createSuperAdmin } from "../src/services/super-admin.service.js";
import { call, signedInUser, signIn, startApi, TEST_PASSWORD, testEmails } from "./api.js";
import { turnOnTwoStep } from "./staff.js";

// The first super admin, made by scripts/create-super-admin.ts.

const api = startApi();
const emails = testEmails("super-admin");

after(async () => {
  await api.close();
  await db.user.deleteMany({ where: { email: { in: emails.all } } });
  await db.$disconnect();
});

/** Runs the script as an operator would, with the passwords piped in. */
function runScript(args: string[], input: string): Promise<{ code: number | null; out: string }> {
  const child = spawn(
    process.execPath,
    ["--env-file-if-exists=.env.test", "--import", "tsx", "scripts/create-super-admin.ts", ...args],
    { stdio: ["pipe", "pipe", "pipe"] },
  );
  let out = "";
  child.stdout.on("data", (chunk) => (out += chunk));
  child.stderr.on("data", (chunk) => (out += chunk));
  child.stdin.end(input);
  return new Promise((resolve) => child.on("close", (code) => resolve({ code, out })));
}

test("a super admin is a new staff account with every permission, recorded in the audit log", async () => {
  const email = emails.next();
  const created = await createSuperAdmin({ email: `  ${email.toUpperCase()} `, name: " Ada Obi ", password: TEST_PASSWORD });
  assert.equal(created.email, email, "trimmed and lowercased");

  const user = await db.user.findUniqueOrThrow({ where: { email }, include: { staffProfile: true } });
  assert.equal(user.kind, "staff");
  assert.equal(user.name, "Ada Obi");
  assert.equal(user.staffProfile?.superAdmin, true);
  assert.equal(user.staffProfile?.roleId, null);
  assert.equal(user.twoStepEnabledAt, null, "turned on at the first sign-in");
  assert.ok(await verifyPassword(TEST_PASSWORD, user.passwordHash));

  const entries = await db.auditLog.findMany({ where: { targetId: user.id } });
  assert.equal(entries.length, 1);
  assert.equal(entries[0]?.action, "staff.create-super-admin");
  assert.equal(entries[0]?.actorId, null, "no staff member made it");

  const session = await signIn(api.base, email);
  const closed = await call(api.base, "/v1/admin/me", { token: session.accessToken });
  assert.equal(closed.body.error.code, "TWO_STEP_REQUIRED");
  await turnOnTwoStep(api.base, session.accessToken);
  const open = await call(api.base, "/v1/admin/me", { token: session.accessToken });
  assert.equal(open.status, 200);
  assert.equal(open.body.superAdmin, true);
});

test("a super admin needs a new address and a good password", async () => {
  const member = await signedInUser(api.base, emails);
  await assert.rejects(createSuperAdmin({ email: member.email, name: "Ada Obi", password: TEST_PASSWORD }), (err) => {
    assert.ok(err instanceof HttpError);
    assert.equal(err.status, 409);
    return true;
  });
  const stillMember = await db.user.findUniqueOrThrow({ where: { email: member.email } });
  assert.equal(stillMember.kind, "member", "the member account is untouched");

  const email = emails.next();
  await assert.rejects(createSuperAdmin({ email, name: "Ada Obi", password: "too short" }), ZodError);
  await assert.rejects(createSuperAdmin({ email: "not an address", name: "Ada Obi", password: TEST_PASSWORD }), ZodError);
  await assert.rejects(createSuperAdmin({ email, name: "  ", password: TEST_PASSWORD }), ZodError);
  const [localPart = ""] = email.split("@");
  await assert.rejects(createSuperAdmin({ email, name: "Ada Obi", password: `${localPart}-password` }), HttpError);
  assert.equal(await db.user.count({ where: { email } }), 0, "nothing was created");
});

test("the script reads the password twice, and explains what's wrong", async () => {
  const email = emails.next();
  const mismatch = await runScript([email, "Ada", "Obi"], `${TEST_PASSWORD}\nsomething else\n`);
  assert.equal(mismatch.code, 1);
  assert.match(mismatch.out, /The passwords don't match/);
  assert.equal(await db.user.count({ where: { email } }), 0);

  const usage = await runScript([email], "");
  assert.equal(usage.code, 1);
  assert.match(usage.out, /Usage: npm run staff:super-admin/);

  const done = await runScript([email, "Ada", "Obi"], `${TEST_PASSWORD}\n${TEST_PASSWORD}\n`);
  assert.equal(done.code, 0, done.out);
  assert.match(done.out, new RegExp(`Created the super admin ${email.replace(/[.]/g, "\\.")}`));
  assert.doesNotMatch(done.out, new RegExp(TEST_PASSWORD), "the password is never shown");
  const user = await db.user.findUniqueOrThrow({ where: { email }, include: { staffProfile: true } });
  assert.equal(user.name, "Ada Obi");
  assert.equal(user.staffProfile?.superAdmin, true);

  const again = await runScript([email, "Ada", "Obi"], `${TEST_PASSWORD}\n${TEST_PASSWORD}\n`);
  assert.equal(again.code, 1);
  assert.match(again.out, /already has an account/);
});
