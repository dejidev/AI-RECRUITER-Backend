import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, test } from "node:test";
import { db } from "../src/lib/db.js";
import { jobSearchBody } from "../src/schemas/public-jobs.schema.js";
import { call, startApi, testEmails } from "./api.js";
import { boardHelpers } from "./board.js";

// The job board's search. Other test files make live jobs at the same time, so every search
// here has a made-up word that only this file's job titles have, or one of its employers.

const api = startApi();
const emails = testEmails("search");
const accountIds: string[] = [];

after(async () => {
  await api.close();
  await db.hiringAccount.deleteMany({ where: { id: { in: accountIds } } });
  await db.user.deleteMany({ where: { email: { in: emails.all } } });
  await db.$disconnect();
});

const { employer, job } = boardHelpers(emails, accountIds);

/** A made-up word, letters only. */
const word = () => Array.from(randomBytes(10), (byte) => "abcdefghijklmnopqrstuvwxyz"[byte % 26]).join("");
const ago = (days: number) => new Date(Date.now() - days * 86_400_000);

type Params = Record<string, string | number | string[]>;

function search(params: Params) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) for (const one of [value].flat()) query.append(key, String(one));
  return call(api.base, `/v1/jobs?${query}`);
}

/** The ids of the jobs found, in order. */
async function found(params: Params) {
  const res = await search(params);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return jobSearchBody.parse(res.body).data.map((job) => job.id);
}

test("keywords find English word forms, the title counting most; only published, listed jobs of active employers show", async () => {
  const tag = word();
  const company = await employer(`Search Test ${tag}`);
  const inTitle = await job(company, { title: `${tag} Plumber`, publishedAt: ago(2) });
  const inText = await job(company, {
    title: `${tag} Site supervisor`,
    description: "You'll lead our plumbers and electricians on building sites across Lagos, and keep the work safe and on time.",
  });
  const electrician = await job(company, { title: `${tag} Electrician`, skills: ["Wiring"] });
  // Never listed:
  await job(company, { title: `${tag} Plumber on pause`, status: "paused" });
  await job(company, { title: `${tag} Plumber draft`, status: "draft", publishedAt: null, deadline: null });
  const unlisted = await job(company, { title: `${tag} Plumber for our own candidates`, applyMode: "private" });
  const suspended = await employer(`Suspended Search ${tag}`, { status: "suspended" });
  await job(suspended, { title: `${tag} Plumber elsewhere` });

  const res = await search({ q: `${tag} plumbers` });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cache-control"), "public, max-age=60");
  const results = jobSearchBody.parse(res.body);
  assert.deepEqual(
    results.data.map((job) => job.id),
    [inTitle, inText],
    "\"plumbers\" finds \"Plumber\" and \"plumbers\", the title first though the other is newer",
  );
  assert.deepEqual({ ...results, data: undefined }, { data: undefined, total: 2, page: 1, limit: 20, pages: 1 });
  assert.equal(results.data[0]!.employer.slug, company.slug);

  assert.deepEqual(await found({ q: `${tag} plumbers`, sort: "newest" }), [inText, inTitle]);
  assert.deepEqual(await found({ q: `${tag} "site supervisor"` }), [inText], "a phrase");
  assert.deepEqual(await found({ q: `${tag} plumbers -supervisor` }), [inTitle], "a word left out");
  assert.deepEqual(await found({ q: `${tag} wiring` }), [electrician], "skills count");
  assert.deepEqual(await found({ employer: company.slug }), [electrician, inText, inTitle], "without keywords, newest first");

  // A private job isn't listed, on the employer's page either, but its page opens from a link.
  const page = await call(api.base, `/v1/employers/${company.slug}`);
  assert.equal(page.body.openJobs, 3);
  assert.ok(!page.body.jobs.some((job: { id: string }) => job.id === unlisted));
  assert.equal((await call(api.base, `/v1/jobs/${unlisted}`)).status, 200);

  // The database keeps the words up to date, and undoes changing them by hand.
  await db.job.update({ where: { id: electrician }, data: { title: `${tag} Plumber and electrician` } });
  await db.$executeRaw`UPDATE "Job" SET "searchVector" = NULL WHERE "id" = ${electrician}::uuid`;
  assert.deepEqual(await found({ q: `${tag} plumbers`, sort: "newest" }), [electrician, inText, inTitle]);
  assert.deepEqual(await found({ q: `${tag} wiring` }), [electrician]);
});

/** Five jobs with a word of their own, from a verified employer and an unverified one. */
async function makeFilterJobs() {
  const tag = word();
  const verified = await employer(`Verified Search ${tag}`);
  const unverified = await employer(`Unverified Search ${tag}`, { verification: "unverified" });
  const engineer = await job(verified, {
    title: `${tag} Senior backend engineer`,
    categoryId: "software-development",
    locations: { create: [{ locationId: "NG-LA-ikeja" }] },
    workArrangement: "on_site",
    employmentType: "full_time",
    seniority: "senior",
    payMin: 300_000,
    payMax: 500_000,
    payPeriod: "month",
    publishedAt: ago(1 / 24),
  });
  const accountant = await job(verified, {
    title: `${tag} Accountant`,
    categoryId: null,
    locations: { create: [{ locationId: "NG-FC" }] },
    workArrangement: "on_site",
    employmentType: "full_time",
    seniority: "lead",
    payMin: 5_000_000,
    payMax: 6_000_000,
    payPeriod: "year",
    publishedAt: ago(2),
  });
  const rider = await job(verified, {
    title: `${tag} Delivery rider`,
    categoryId: "driving-transport",
    locations: undefined,
    workArrangement: "remote",
    employmentType: "contract",
    seniority: "mid",
    payMin: 200_000,
    payPeriod: "month",
    publishedAt: ago(5),
  });
  const junior = await job(unverified, {
    title: `${tag} Junior frontend developer`,
    categoryId: "software-development",
    workArrangement: "hybrid",
    employmentType: "part_time",
    seniority: "entry",
    payMin: 600_000,
    payMax: 900_000,
    payPeriod: "month",
    showPay: false,
    publishedAt: ago(10),
  });
  const fleet = await job(unverified, {
    title: `${tag} Fleet manager`,
    categoryId: "driving-transport",
    locations: { create: [{ locationId: "NG-FC" }] },
    workArrangement: "on_site",
    employmentType: "full_time",
    seniority: "senior",
    payMin: 500_000,
    payMax: 700_000,
    currency: "USD",
    payPeriod: "month",
    publishedAt: ago(40),
  });
  return { tag, unverified, engineer, accountant, rider, junior, fleet };
}

let filterJobs: ReturnType<typeof makeFilterJobs> | undefined;

test("each filter finds the jobs that match it, and filters given together must all match", async () => {
  const { tag, unverified, engineer, accountant, rider, junior, fleet } = await (filterJobs ??= makeFilterJobs());
  const cases: [Params, string[], string][] = [
    [{}, [engineer, accountant, rider, junior, fleet], "no filter: all of them"],
    [{ category: "software-development" }, [engineer, junior], "a category"],
    [{ category: "driving-transport" }, [rider, fleet], "another category"],
    [{ location: "NG-LA" }, [engineer, junior], "a state, with its cities"],
    [{ location: "NG-LA-ikeja" }, [engineer], "a city"],
    [{ location: "NG-FC" }, [accountant, fleet], "another state"],
    [{ workArrangement: "remote" }, [rider], "an arrangement"],
    [{ workArrangement: ["remote", "hybrid"] }, [rider, junior], "either of two arrangements"],
    [{ employmentType: "full_time" }, [engineer, accountant, fleet], "a type"],
    [{ employmentType: ["contract", "part_time"] }, [rider, junior], "either of two types"],
    [{ seniority: "senior" }, [engineer, fleet], "a seniority"],
    [{ seniority: ["entry", "lead"] }, [accountant, junior], "either of two seniorities"],
    [{ verifiedOnly: "true" }, [engineer, accountant, rider], "verified employers only"],
    [{ verifiedOnly: "false" }, [engineer, accountant, rider, junior, fleet], "verified or not"],
    [{ postedWithin: 1 }, [engineer], "the last day"],
    [{ postedWithin: 7 }, [engineer, accountant, rider], "the last week"],
    [{ postedWithin: 30 }, [engineer, accountant, rider, junior], "the last 30 days"],
    [{ payFrom: 150_000 }, [engineer, rider], "pay: the top figure, or the only one, reaches it"],
    [{ payFrom: 500_000 }, [engineer], "pay: reaching it exactly counts"],
    [{ payFrom: 500_001 }, [], "pay: hidden pay, dollars and yearly pay don't count"],
    [{ employer: unverified.slug }, [junior, fleet], "one employer"],
    [{ category: "software-development", verifiedOnly: "true", location: "NG-LA" }, [engineer], "together"],
    [{ category: "driving-transport", workArrangement: "on_site", postedWithin: 30 }, [], "together, nothing matches"],
  ];
  for (const [filters, expected, why] of cases) {
    assert.deepEqual(await found({ q: tag, sort: "newest", ...filters }), expected, why);
  }

  const wrongFilters: Params[] = [{ workArrangement: "flying" }, { postedWithin: 2 }, { verifiedOnly: "yes" }, { payFrom: 0 }, { employer: "Not A Slug" }];
  for (const wrong of wrongFilters) {
    const res = await search({ q: tag, ...wrong });
    assert.equal(res.status, 400, JSON.stringify(wrong));
    assert.equal(res.body.error.code, "VALIDATION_FAILED");
  }
});

test("results come a numbered page at a time, with the total", async () => {
  const { tag, engineer, accountant, rider, junior, fleet } = await (filterJobs ??= makeFilterJobs());
  const newest = [engineer, accountant, rider, junior, fleet];
  const pageOf = async (page: number) => jobSearchBody.parse((await search({ q: tag, sort: "newest", limit: 2, page })).body);

  const first = await pageOf(1);
  assert.deepEqual(first.data.map((job) => job.id), newest.slice(0, 2));
  assert.deepEqual({ ...first, data: undefined }, { data: undefined, total: 5, page: 1, limit: 2, pages: 3 });
  assert.deepEqual((await pageOf(2)).data.map((job) => job.id), newest.slice(2, 4));
  assert.deepEqual((await pageOf(3)).data.map((job) => job.id), newest.slice(4));
  const past = await pageOf(4);
  assert.deepEqual([past.data, past.total, past.pages], [[], 5, 3], "past the last page: no jobs, the same total");

  const nothing = jobSearchBody.parse((await search({ q: word() })).body);
  assert.deepEqual(nothing, { data: [], total: 0, page: 1, limit: 20, pages: 0 });

  const wrongPages: Params[] = [{ page: 0 }, { page: 501 }, { limit: 0 }, { limit: 51 }];
  for (const wrong of wrongPages) {
    assert.equal((await search({ q: tag, ...wrong })).status, 400, JSON.stringify(wrong));
  }
});
