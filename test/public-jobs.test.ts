import assert from "node:assert/strict";
import { after, test } from "node:test";
import type { HiringAccountKind, HiringAccountStatus, HiringAccountVerification, Prisma } from "../src/generated/prisma/client.js";
import { db } from "../src/lib/db.js";
import { dateInLagos } from "../src/schemas/jobs.schema.js";
import { publicJobBody } from "../src/schemas/public-jobs.schema.js";
import { call, startApi, testEmails } from "./api.js";
import { addMember, plainUser } from "./team.js";

// The public job board: what anyone sees, signed in or not. Employers and jobs are made
// directly in the database: these tests are about what the board shows, not how jobs get there.

const api = startApi();
const emails = testEmails("board");
const accountIds: string[] = [];

after(async () => {
  await api.close();
  await db.hiringAccount.deleteMany({ where: { id: { in: accountIds } } });
  await db.user.deleteMany({ where: { email: { in: emails.all } } });
  await db.$disconnect();
});

const day = (days: number) => new Date(`${dateInLagos(new Date(Date.now() + days * 86_400_000))}T00:00:00Z`);

type Employer = { accountId: string; leadId: string };

/** A hiring account, verified unless told otherwise, with an owner who leads its jobs. */
async function employer(
  name: string,
  options: { kind?: HiringAccountKind; verification?: HiringAccountVerification; status?: HiringAccountStatus } = {},
): Promise<Employer> {
  const verification = options.verification ?? "domain";
  const account = await db.hiringAccount.create({
    data: { name, kind: options.kind ?? "company", verification, verifiedAt: verification === "unverified" ? null : new Date(), status: options.status ?? "active" },
  });
  accountIds.push(account.id);
  const owner = await plainUser(emails);
  const lead = await addMember(account.id, owner.id, "owner");
  return { accountId: account.id, leadId: lead.id };
}

const OPEN = {
  title: "Backend developer",
  status: "published",
  description:
    "We're looking for a backend developer to build and run the APIs behind our payments app, working with a small team in Ikeja.",
  categoryId: "software-development",
  employmentType: "full_time",
  workArrangement: "on_site",
} as const;

/** A job, live unless the data says otherwise, in Lagos. */
async function job(owner: Employer, data: Partial<Prisma.JobUncheckedCreateInput> = {}) {
  const { id } = await db.job.create({
    data: {
      accountId: owner.accountId,
      leadId: owner.leadId,
      ...OPEN,
      publishedAt: new Date(),
      deadline: day(20),
      locations: { create: [{ locationId: "NG-LA" }] },
      ...data,
    },
    select: { id: true },
  });
  return id;
}

const page = (jobId: string) => call(api.base, `/v1/jobs/${jobId}`);

test("an open job's page shows applicants what they need, and keeps the rest to the hiring team", async () => {
  const company = await employer("Paystack Test Ltd");
  const jobId = await job(company, {
    payMin: 400000,
    payMax: 600000,
    payPeriod: "month",
    skills: ["Node.js", "PostgreSQL"],
    benefits: ["Health insurance"],
    flaggedPhrases: ["refundable fee"],
    questions: {
      create: [
        { position: 0, prompt: "Have you built a payments API?", type: "yes_no", required: true, acceptedAnswers: ["yes"] },
        { position: 1, prompt: "Which language do you use most?", type: "single_choice", required: false, options: ["TypeScript", "Go"] },
      ],
    },
  });

  const res = await page(jobId);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const shown = publicJobBody.parse(res.body); // a strict schema: nothing else slips in
  assert.equal(res.headers.get("cache-control"), "public, max-age=60");
  assert.deepEqual(shown.employer, { name: "Paystack Test Ltd", kind: "company", verified: true, logoUrl: null });
  assert.deepEqual(shown.pay, { min: 400000, max: 600000, currency: "NGN", period: "month" });
  assert.equal(shown.status, "published");
  assert.equal(shown.acceptingApplications, true);
  assert.deepEqual(shown.locations.map((l) => l.id), ["NG-LA"]);
  assert.deepEqual(shown.questions.map((q) => [q.prompt, q.type, q.required, q.options]), [
    ["Have you built a payments API?", "yes_no", true, []],
    ["Which language do you use most?", "single_choice", false, ["TypeScript", "Go"]],
  ]);
  const text = JSON.stringify(res.body);
  for (const secret of ["lead", "canEdit", "acceptedAnswers", "flaggedPhrases", "reviewNote", "refundable fee"]) assert.ok(!text.includes(secret), secret);

  // Pay the employer keeps private, and a paused job: shown, without applying.
  await db.job.update({ where: { id: jobId }, data: { showPay: false, status: "paused" } });
  const paused = publicJobBody.parse((await page(jobId)).body);
  assert.equal(paused.pay, null);
  assert.equal(paused.status, "paused");
  assert.equal(paused.acceptingApplications, false);
});

test("drafts, jobs in review and employers who can't post are 404; closed and expired jobs are 410", async () => {
  const company = await employer("Hidden Jobs Ltd");
  const now = new Date();
  const cases: [Partial<Prisma.JobUncheckedCreateInput>, number, string][] = [
    [{ status: "draft", publishedAt: null, deadline: null }, 404, "a draft"],
    [{ status: "pending_review", publishedAt: null, submittedAt: now }, 404, "waiting for review"],
    [{ status: "closed", closedAt: now, closeReason: "filled" }, 410, "closed"],
    [{ status: "expired", closedAt: now }, 410, "expired"],
  ];
  for (const [data, status, why] of cases) {
    const res = await page(await job(company, data));
    assert.equal(res.status, status, why);
    assert.equal(res.body.error.code, status === 404 ? "NOT_FOUND" : "GONE", why);
  }
  const suspended = await employer("Suspended Jobs Ltd", { status: "suspended" });
  assert.equal((await page(await job(suspended))).status, 404, "a suspended account's jobs are hidden");
  assert.equal((await page("not-an-id")).status, 400);
});

test("an agency names its client unless it's confidential; an individual shows their first name only", async () => {
  const agency = await employer("Talent Partners Test", { kind: "agency" });
  const named = await db.agencyClient.create({ data: { accountId: agency.accountId, name: "Dangote Test Plc" } });
  const secret = await db.agencyClient.create({ data: { accountId: agency.accountId, name: "Secret Bank Test", confidential: true } });
  assert.deepEqual((await page(await job(agency, { clientId: named.id }))).body.client, { name: "Dangote Test Plc", confidential: false });
  const hidden = await page(await job(agency, { clientId: secret.id }));
  assert.deepEqual(hidden.body.client, { name: null, confidential: true });
  assert.ok(!JSON.stringify(hidden.body).includes("Secret Bank"));

  const person = await employer("Bola Adeyemi Okafor", { kind: "individual", verification: "unverified" });
  const res = await page(await job(person, { workArrangement: "remote", locations: undefined }));
  const shown = publicJobBody.parse(res.body);
  assert.deepEqual(shown.employer, { name: "Bola", kind: "individual", verified: false, logoUrl: null });
  assert.ok(!JSON.stringify(res.body).includes("Okafor"));
});
