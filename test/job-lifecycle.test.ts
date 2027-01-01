import assert from "node:assert/strict";
import { after, test } from "node:test";
import { db } from "../src/lib/db.js";
import { dateInLagos, jobBody } from "../src/schemas/jobs.schema.js";
import { call, signedInUser, startApi, testEmails, type Reply } from "./api.js";
import { ownerWithCompany, signedInMember } from "./team.js";

// A job's life after the draft: publishing, review, pausing, closing and expiry.

const api = startApi();
const emails = testEmails("lifecycle");
const accountIds: string[] = [];

after(async () => {
  await api.close();
  await db.hiringAccount.deleteMany({ where: { id: { in: accountIds } } });
  await db.user.deleteMany({ where: { email: { in: emails.all } } });
  await db.$disconnect();
});

/** Everything a job needs to be published, beyond its title. */
const COMPLETE = {
  description:
    "We're looking for a backend developer to build and run the APIs behind our payments app, working with a small team in Ikeja.",
  categoryId: "software-development",
  employmentType: "full_time",
  workArrangement: "on_site",
  locationIds: ["NG-LA"],
} as const;

const fieldsOf = (res: Reply) => (res.body?.error?.details ?? []).map((d: { field: string }) => d.field);
const inDays = (days: number) => dateInLagos(new Date(Date.now() + days * 86_400_000));

async function verify(accountId: string) {
  await db.hiringAccount.update({ where: { id: accountId }, data: { verification: "domain", verifiedAt: new Date() } });
}

async function draft(accountId: string, token: string, fields: object = COMPLETE) {
  const res = await call(api.base, `/v1/accounts/${accountId}/jobs`, { token, body: { title: "Backend developer", ...fields } });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return `/v1/accounts/${accountId}/jobs/${res.body.id}`;
}

const publish = (jobPath: string, token: string) => call(api.base, `${jobPath}/publish`, { method: "POST", token });

test("a complete job from a verified company goes live at once; an incomplete one lists what it needs", async () => {
  const { accountId } = await ownerWithCompany(api.base, emails, accountIds);
  await verify(accountId);
  const lead = await signedInMember(api.base, emails, accountId, "lead_hiring_manager");
  const otherLead = await signedInMember(api.base, emails, accountId, "lead_hiring_manager");
  const member = await signedInMember(api.base, emails, accountId, "team_member");
  const token = lead.accessToken;
  const jobPath = await draft(accountId, token, {});

  let res = await publish(jobPath, token);
  assert.equal(res.status, 409);
  assert.equal(res.body.error.code, "JOB_INCOMPLETE");
  assert.deepEqual(fieldsOf(res), ["description", "categoryId", "employmentType", "workArrangement", "locationIds"], "everything missing at once");

  const patch = (body: object) => call(api.base, jobPath, { method: "PATCH", token, body });
  assert.equal((await patch({ ...COMPLETE, description: "Too short to tell anyone what the job is.", applyMode: "external" })).status, 200);
  res = await publish(jobPath, token);
  assert.deepEqual(fieldsOf(res), ["description", "externalUrl"]);
  assert.equal((await patch({ description: COMPLETE.description, workArrangement: "remote", locationIds: [], applyMode: "on_platform" })).status, 200);

  assert.equal((await publish(jobPath, member.accessToken)).status, 403, "team members don't publish");
  assert.equal((await publish(jobPath, otherLead.accessToken)).status, 404, "nor other leads");

  const before = Date.now();
  res = await publish(jobPath, token);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const job = jobBody.parse(res.body);
  assert.equal(job.status, "published", "a remote job needs no location");
  assert.ok(Date.parse(job.publishedAt!) >= before - 5000);
  assert.equal(job.deadline, inDays(30), "a job without a deadline gets one 30 days ahead");
  assert.ok(!("flaggedPhrases" in res.body), "the scam check's matches are for staff");

  res = await publish(jobPath, token);
  assert.equal(res.status, 409, "only drafts are published");
  assert.equal(res.body.error.code, "CONFLICT");
});

test("staff review first: unverified accounts, individuals, domestic jobs and jobs that ask for money", async () => {
  const unverified = await ownerWithCompany(api.base, emails, accountIds);
  const company = await ownerWithCompany(api.base, emails, accountIds);
  await verify(company.accountId);
  const person = await signedInUser(api.base, emails);
  const individual = await call(api.base, "/v1/accounts", { token: person.accessToken, body: { kind: "individual", name: "Bola Ade" } });
  assert.equal(individual.status, 201);
  accountIds.push(individual.body.id);
  await verify(individual.body.id);

  const token = company.owner.accessToken;
  const cases: [string, string, string][] = [
    [await draft(unverified.accountId, unverified.owner.accessToken, { ...COMPLETE, deadline: inDays(10) }), unverified.owner.accessToken, "an unverified account"],
    [await draft(individual.body.id, person.accessToken, { ...COMPLETE, workArrangement: "remote", locationIds: [] }), person.accessToken, "an individual"],
    [await draft(company.accountId, token, { ...COMPLETE, categoryId: "domestic-work" }), token, "a domestic job"],
    [
      await draft(company.accountId, token, { ...COMPLETE, description: `${COMPLETE.description} Shortlisted candidates pay a Registration  Fee of N5,000.` }),
      token,
      "a registration fee",
    ],
  ];
  for (const [jobPath, who, why] of cases) {
    const res = await publish(jobPath, who);
    assert.equal(res.status, 200, why);
    assert.equal(res.body.status, "pending_review", why);
    assert.equal(res.body.publishedAt, null, why);
  }
  assert.equal((await db.job.findFirstOrThrow({ where: { id: cases[0]![0].split("/").pop()! } })).deadline?.toISOString().slice(0, 10), inDays(10), "its own deadline kept");
  const flagged = await db.job.findUniqueOrThrow({ where: { id: cases[3]![0].split("/").pop()! } });
  assert.deepEqual(flagged.flaggedPhrases, ["registration fee"], "staff see what matched");
  assert.ok(flagged.submittedAt, "and since when it waits");

  // Screening questions count too.
  const asks = await draft(company.accountId, token);
  const questions = await call(api.base, `${asks}/questions`, {
    method: "PUT",
    token,
    body: { questions: [{ prompt: "Can you pay the form fee on your first day?", type: "yes_no" }] },
  });
  assert.equal(questions.status, 200);
  assert.equal((await publish(asks, token)).body.status, "pending_review");
});

test("an unverified account has at most 5 jobs live or waiting for review, and a passed deadline needs changing", async () => {
  const { owner, accountId } = await ownerWithCompany(api.base, emails, accountIds);
  const token = owner.accessToken;
  const ownerMembership = await db.membership.findFirstOrThrow({ where: { accountId, role: "owner" } });
  await db.job.createMany({
    data: Array.from({ length: 5 }, (_, i) => ({
      accountId,
      leadId: ownerMembership.id,
      title: `Waiting ${i}`,
      status: "pending_review" as const,
      submittedAt: new Date(),
    })),
  });

  const jobPath = await draft(accountId, token);
  const res = await publish(jobPath, token);
  assert.equal(res.status, 409);
  assert.match(res.body.error.message, /5 jobs live or waiting for review/);

  const jobId = jobPath.split("/").pop()!;
  await db.job.update({ where: { id: jobId }, data: { deadline: new Date(`${inDays(-1)}T00:00:00Z`) } });
  const stale = await publish(jobPath, token);
  assert.equal(stale.body.error.code, "JOB_INCOMPLETE", "what's missing comes before the limit");
  assert.deepEqual(fieldsOf(stale), ["deadline"]);
});

test("the database keeps each status's fields", async () => {
  const { accountId } = await ownerWithCompany(api.base, emails, accountIds);
  const leadId = (await db.membership.findFirstOrThrow({ where: { accountId, role: "owner" } })).id;
  const base = { accountId, leadId, title: "Cashier" };
  const deadline = new Date(`${inDays(5)}T00:00:00Z`);
  const now = new Date();
  for (const [data, why] of [
    [{ status: "pending_review" }, "waiting for review since when"],
    [{ submittedAt: now }, "only while waiting"],
    [{ status: "published", deadline }, "live jobs know when they went live"],
    [{ status: "published", publishedAt: now }, "live jobs have a deadline"],
    [{ status: "closed", publishedAt: now, closedAt: now }, "closed jobs say why"],
    [{ status: "expired", publishedAt: now }, "expired jobs say when"],
    [{ closeReason: "filled" }, "only closed jobs have a reason"],
    [{ status: "published", publishedAt: now, deadline, reviewNote: "Fix the pay" }, "staff notes are for drafts"],
  ] as const) {
    await assert.rejects(db.job.create({ data: { ...base, ...data } }), why);
  }
  await db.job.create({ data: { ...base, status: "closed", publishedAt: now, closedAt: now, closeReason: "filled" } });
});
