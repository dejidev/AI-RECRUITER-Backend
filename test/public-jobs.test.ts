import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, test } from "node:test";
import type { HiringAccountKind, HiringAccountStatus, HiringAccountVerification, Prisma } from "../src/generated/prisma/client.js";
import { db } from "../src/lib/db.js";
import { dateInLagos } from "../src/schemas/jobs.schema.js";
import { employerPageBody, publicJobBody } from "../src/schemas/public-jobs.schema.js";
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
  options: {
    kind?: HiringAccountKind;
    verification?: HiringAccountVerification;
    status?: HiringAccountStatus;
    profile?: { website?: string; industry?: string; size?: string; location?: string; about?: string };
  } = {},
): Promise<Employer & { slug: string }> {
  const verification = options.verification ?? "domain";
  const account = await db.hiringAccount.create({
    data: {
      name,
      kind: options.kind ?? "company",
      verification,
      verifiedAt: verification === "unverified" ? null : new Date(),
      status: options.status ?? "active",
      ...options.profile,
    },
  });
  accountIds.push(account.id);
  const owner = await plainUser(emails);
  const lead = await addMember(account.id, owner.id, "owner");
  return { accountId: account.id, leadId: lead.id, slug: account.slug };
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
  assert.deepEqual(shown.employer, { slug: company.slug, name: "Paystack Test Ltd", kind: "company", verified: true, logoUrl: null });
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
  assert.deepEqual(shown.employer, { slug: person.slug, name: "Bola", kind: "individual", verified: false, logoUrl: null });
  assert.ok(!JSON.stringify(res.body).includes("Okafor"));
});

test("every hiring account gets an address from its name, kept when it's renamed", async () => {
  const tag = randomUUID().slice(0, 8);
  const first = await employer(`Ọlá Foods & Co. ${tag}`);
  assert.equal(first.slug, `ola-foods-co-${tag}`, "lowercase letters without accents, digits and dashes");
  const second = await employer(`Ola Foods Co ${tag}`);
  assert.equal(second.slug, `ola-foods-co-${tag}-2`, "a number when the name is taken");
  const person = await employer(`Ṣadé Bello ${tag}`, { kind: "individual", verification: "unverified" });
  assert.match(person.slug, /^sade-[0-9a-f]{6}$/, "an individual's first name and a random part");
  const symbols = await employer("!!!");
  assert.match(symbols.slug, /^employer(-\d+)?$/);

  // Two accounts with one name, the second made while the first's transaction is still open:
  // it waits for the first, then takes the next number, instead of failing on the unique index.
  const twin = { data: { kind: "company" as const, name: `Twin Ltd ${tag}` }, select: { id: true, slug: true } };
  let started!: (pid: number) => void;
  let release!: () => void;
  const firstStarted = new Promise<number>((resolve) => (started = resolve));
  const released = new Promise<void>((resolve) => (release = resolve));
  const firstTwin = db.$transaction(
    async (tx) => {
      const made = await tx.hiringAccount.create(twin);
      const [{ pid }] = await tx.$queryRaw<[{ pid: number }]>`SELECT pg_backend_pid() AS pid`;
      started(pid);
      await released;
      return made;
    },
    { timeout: 120_000 },
  );
  firstTwin.catch(() => {}); // settled below
  const pid = await firstStarted;
  const secondTwin = db.hiringAccount.create(twin);
  secondTwin.catch(() => {});
  try {
    // The first commits only once the database shows the second waiting for it.
    for (let waited = 0; ; waited += 250) {
      const [{ blocked }] = await db.$queryRaw<[{ blocked: number }]>`
        SELECT count(*)::int AS blocked FROM pg_stat_activity WHERE ${pid}::int = ANY(pg_blocking_pids(pid))`;
      if (blocked > 0) break;
      assert.ok(waited < 60_000, "the second account never reached the database");
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  } finally {
    release();
  }
  const twins = await Promise.allSettled([firstTwin, secondTwin]);
  for (const result of twins) if (result.status === "fulfilled") accountIds.push(result.value.id);
  assert.deepEqual(
    twins.map((result) => (result.status === "fulfilled" ? result.value.slug : `failed: ${String(result.reason).slice(0, 80)}`)),
    [`twin-ltd-${tag}`, `twin-ltd-${tag}-2`],
  );

  await db.hiringAccount.update({ where: { id: first.accountId }, data: { name: "Renamed Foods" } });
  assert.equal((await db.hiringAccount.findUniqueOrThrow({ where: { id: first.accountId } })).slug, first.slug, "links keep working");
  await assert.rejects(db.hiringAccount.update({ where: { id: second.accountId }, data: { slug: "Not A Slug" } }), "the database keeps the format");
});

test("an employer's page shows its profile and its newest live jobs; an individual's, their first name and area", async () => {
  const tag = randomUUID().slice(0, 8);
  const company = await employer(`Kuda Test ${tag}`, {
    profile: { website: "https://kuda.example", industry: "Banking", size: "201-500", location: "Yaba, Lagos", about: "A bank for everyone." },
  });
  const older = await job(company, { title: "Product designer", publishedAt: new Date(Date.now() - 86_400_000) });
  const newer = await job(company, { title: "Backend developer" });
  await job(company, { title: "Paused job", status: "paused" });
  await job(company, { title: "A draft", status: "draft", publishedAt: null, deadline: null });

  const res = await call(api.base, `/v1/employers/${company.slug}`);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const shown = employerPageBody.parse(res.body);
  assert.equal(res.headers.get("cache-control"), "public, max-age=60");
  assert.equal(shown.name, `Kuda Test ${tag}`);
  assert.equal(shown.slug, company.slug);
  assert.deepEqual([shown.website, shown.industry, shown.size, shown.location, shown.about], ["https://kuda.example", "Banking", "201-500", "Yaba, Lagos", "A bank for everyone."]);
  assert.equal(shown.openJobs, 2, "live jobs only");
  assert.deepEqual(shown.jobs.map((j) => j.id), [newer, older], "newest first");
  assert.equal(shown.jobs[0]!.employer.slug, company.slug);
  assert.equal((await call(api.base, `/v1/jobs/${newer}`)).body.employer.slug, company.slug, "a job links to its employer");

  const person = await employer(`Tunde Bakare ${tag}`, {
    kind: "individual",
    verification: "unverified",
    profile: { location: "Lekki, Lagos", about: "Looking for a driver for my family" },
  });
  await job(person, { title: "Family driver", categoryId: "driving-transport" });
  const mine = employerPageBody.parse((await call(api.base, `/v1/employers/${person.slug}`)).body);
  assert.equal(mine.name, "Tunde");
  assert.equal(mine.location, "Lekki, Lagos");
  assert.deepEqual([mine.website, mine.about, mine.logoUrl], [null, null, null], "not even their bio");
  assert.equal(mine.jobs[0]!.employer.name, "Tunde");

  const suspended = await employer(`Suspended Test ${tag}`, { status: "suspended" });
  assert.equal((await call(api.base, `/v1/employers/${suspended.slug}`)).status, 404);
  assert.equal((await call(api.base, `/v1/employers/no-such-employer-${tag}`)).status, 404);
  assert.equal((await call(api.base, "/v1/employers/Not%20A%20Slug")).status, 400);
});
