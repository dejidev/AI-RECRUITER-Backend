import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { app } from "../src/app.js";
import { db } from "../src/lib/db.js";
import { makePdf } from "./make-pdf.js";

const PASSWORD = "Passw0rd!";
const server = app.listen(0);
let base = "";

async function call(method: string, path: string, opts: { token?: string; body?: unknown } = {}) {
  const headers: Record<string, string> = {};
  if (opts.token) headers.Authorization = opts.token;
  let body: FormData | string | undefined;
  if (opts.body instanceof FormData) {
    body = opts.body;
  } else if (opts.body !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(opts.body);
  }
  const res = await fetch(base + path, { method, headers, body });
  return { status: res.status, body: (await res.json()) as any };
}

async function signUp(email: string): Promise<string> {
  const res = await call("POST", "/auth/email/sign-up", { body: { email, password: PASSWORD } });
  return res.body.token;
}

const job = {
  jobTitle: "Backend Engineer",
  jobDescription: "Build APIs",
  category: "Engineering",
  location: "Lagos",
  employmentType: "Full-time",
  experienceLevel: "Mid-level",
  deadline: "2099-12-31",
  responsibilities: "Ship",
  requirements: "Node",
  benefits: "Lunch",
  salaryMin: 100,
  salaryMax: 200,
  currency: "NGN",
};

async function createJob(token: string, changes = {}): Promise<string> {
  const res = await call("POST", "/job", { token, body: { ...job, ...changes } });
  return res.body.data.jobId;
}

const adaPdf = makePdf(["Ada Obi", "ada@example.com", "+234 801 234 5678"]);

function applyTo(jobId: string, file = adaPdf) {
  const body = new FormData();
  body.append("resume", new Blob([file]), "cv.pdf");
  return call("POST", `/apply/${jobId}/upload-resume`, { body });
}

before(async () => {
  const name = new URL(process.env.DATABASE_URL!).pathname;
  assert.ok(name.endsWith("_test"), "refusing to wipe a database not named *_test");
  await db.user.deleteMany();
  base = `http://localhost:${(server.address() as AddressInfo).port}/interface`;
});
after(async () => {
  server.close();
  await db.$disconnect();
});

test("sign-up and sign-in", async () => {
  const good = { email: "Auth@Example.com", password: PASSWORD };
  const up = await call("POST", "/auth/email/sign-up", { body: good });
  assert.equal(up.status, 201);
  assert.equal(up.body.data.userId, "auth@example.com");
  assert.equal((await call("POST", "/auth/email/sign-up", { body: good })).status, 409);

  assert.equal((await call("POST", "/auth/email/sign-in", { body: good })).status, 200);
  const bad = await call("POST", "/auth/email/sign-in", { body: { ...good, password: "nope" } });
  assert.deepEqual(
    [bad.status, bad.body.error.code, bad.body.error.message],
    [401, "UNAUTHENTICATED", "Invalid Credentials"],
  );

  const weak = { email: "weak@example.com", password: "password" };
  assert.equal((await call("POST", "/auth/email/sign-up", { body: weak })).status, 400);
});

test("recruiter routes need a valid token", async () => {
  for (const [method, path] of [
    ["GET", "/job"],
    ["POST", "/job"],
    ["GET", "/apply"],
    ["PUT", "/apply/1"],
    ["GET", "/apply/1/resume"],
    ["GET", "/role-matching/list"],
  ] as const) {
    assert.equal((await call(method, path)).status, 401, `${method} ${path}`);
    assert.equal((await call(method, path, { token: "junk" })).status, 401, `${method} ${path}`);
  }
});

test("job lifecycle", async () => {
  const token = await signUp("jobs@example.com");
  const id = await createJob(token);

  const detail = (await call("GET", `/job/${id}`, { token })).body.data;
  assert.equal(detail.deadline, "2099-12-31");
  assert.equal(detail.applicationLink, `http://localhost:5173/apply/${id}`);

  // The edit form sends salaries as strings.
  const changes = { ...job, jobTitle: "Lead", salaryMin: "300", salaryMax: "400", isActive: false };
  assert.equal((await call("PUT", `/job/${id}`, { token, body: changes })).status, 200);
  const list = (await call("GET", "/job", { token })).body;
  assert.deepEqual([list.total, list.data[0].jobTitle, list.data[0].isActive], [1, "Lead", false]);

  const invalid = { ...job, salaryMin: 5, salaryMax: 1 };
  assert.equal((await call("POST", "/job", { token, body: invalid })).status, 400);

  assert.equal((await call("DELETE", `/job/${id}`, { token })).status, 200);
  assert.equal((await call("GET", `/job/${id}`, { token })).status, 404);
});

test("applying and moving an applicant", async () => {
  const token = await signUp("apply@example.com");
  const id = await createJob(token);

  assert.equal((await applyTo(id)).status, 201);
  assert.equal((await applyTo(id)).status, 409);

  const [application] = (await call("GET", "/apply", { token })).body.data;
  assert.equal(application.candidate.name, "Ada Obi");
  assert.equal(application.candidate.email, "ada@example.com");
  assert.equal(application.candidate.contactInfo.phone, "+234 801 234 5678");
  assert.equal(application.status, "applied");
  assert.equal((await call("GET", "/job", { token })).body.data[0].applicantsCount, 1);

  const path = `/apply/${application.id}`;
  assert.equal((await call("PUT", path, { token, body: { status: "hired" } })).status, 200);
  assert.equal((await call("PUT", path, { token, body: { status: "promoted" } })).status, 400);
  assert.equal((await call("GET", "/apply", { token })).body.data[0].status, "hired");

  const file = await fetch(`${base}${path}/resume`, { headers: { Authorization: token } });
  assert.equal(file.headers.get("content-type"), "application/pdf");
  assert.deepEqual(new Uint8Array(await file.arrayBuffer()), adaPdf);
});

test("bad uploads and closed jobs are refused", async () => {
  const token = await signUp("closed@example.com");
  const open = await createJob(token);
  const text = new TextEncoder().encode("just text, renamed to .pdf");
  assert.equal((await applyTo(open, text)).status, 400);
  assert.equal((await applyTo(open, new Uint8Array(6 * 1024 * 1024))).status, 413);
  assert.equal((await applyTo("missing")).status, 404);
  assert.equal((await applyTo(await createJob(token, { isActive: false }))).status, 410);
  assert.equal((await applyTo(await createJob(token, { deadline: "2020-01-01" }))).status, 410);
});

test("recruiters cannot see or change each other's data", async () => {
  const owner = await signUp("owner@example.com");
  const token = await signUp("other@example.com");
  const id = await createJob(owner);
  await applyTo(id);
  const [application] = (await call("GET", "/apply", { token: owner })).body.data;

  assert.deepEqual((await call("GET", "/job", { token })).body.data, []);
  assert.deepEqual((await call("GET", "/apply", { token })).body.data, []);
  assert.equal((await call("GET", `/job/${id}`, { token })).status, 404);
  assert.equal((await call("PUT", `/job/${id}`, { token, body: job })).status, 404);
  assert.equal((await call("DELETE", `/job/${id}`, { token })).status, 404);
  const path = `/apply/${application.id}`;
  assert.equal((await call("PUT", path, { token, body: { status: "hired" } })).status, 404);
  assert.equal((await call("GET", `${path}/resume`, { token })).status, 404);
});
