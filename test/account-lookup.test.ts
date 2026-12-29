import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import { db } from "../src/lib/db.js";
import { lookupBody } from "../src/schemas/accounts.schema.js";
import { LOOKUP_LIMIT } from "../src/services/accounts.service.js";
import { call, signedInUser, startApi, testEmails } from "./api.js";

// Finding a company or agency by name, website, domain or work email address.

const api = startApi();
const emails = testEmails("lookup");
// Other test files make accounts at the same time, so every name and domain here has a tag.
const tag = `zq${randomBytes(3).toString("hex")}`;
const accountIds: string[] = [];
let token = "";

after(async () => {
  await api.close();
  await db.hiringAccount.deleteMany({ where: { id: { in: accountIds } } });
  await db.user.deleteMany({ where: { email: { in: emails.all } } });
  await db.$disconnect();
});

async function create(body: Record<string, unknown>) {
  const res = await call(api.base, "/v1/accounts", { token, body });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  accountIds.push(res.body.id);
  return res.body.id as string;
}

/** Accounts lookup needs but nobody owns, made directly: one user may own only 5. */
async function agency(name: string) {
  const { id } = await db.hiringAccount.create({ data: { kind: "agency", name }, select: { id: true } });
  accountIds.push(id);
  return id;
}

async function lookup(q: string) {
  const res = await call(api.base, `/v1/accounts/lookup?q=${encodeURIComponent(q)}`, { token });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  lookupBody.parse(res.body);
  return res.body.data as { id: string; name: string; kind: string; domain: string | null }[];
}

let foods = "";
let sameDomain = "";
let talent = "";
let person = "";

before(async () => {
  token = (await signedInUser(api.base, emails)).accessToken;
  foods = await create({ kind: "company", name: `${tag} Foods`, website: `www.${tag}foods.ng`, location: "Ikeja, Lagos", about: "Snacks." });
  // A second account at the same domain, which staff have verified: it comes first.
  sameDomain = await create({ kind: "company", name: "Plain Name Holdings", website: `https://${tag}foods.ng/group` });
  await db.hiringAccount.update({ where: { id: sameDomain }, data: { verification: "admin", verifiedAt: new Date() } });
  talent = await create({ kind: "agency", name: `${tag} Talent` });
  person = await create({ kind: "individual", name: `${tag} Person` });
});

test("names match in any case; individuals never appear, and only what a listing shows", async () => {
  const found = await lookup(tag.toUpperCase());
  assert.deepEqual(found.map((a) => a.id).sort(), [foods, talent].sort());
  const company = found.find((a) => a.id === foods);
  assert.deepEqual(company, {
    id: foods,
    kind: "company",
    name: `${tag} Foods`,
    domain: `${tag}foods.ng`,
    location: "Ikeja, Lagos",
    verification: "unverified",
    logoUrl: null,
  });
});

test("done when: each kind can be created and found", async () => {
  // Companies and agencies are found by lookup, as someone looking for their employer would.
  const found = await lookup(tag);
  assert.deepEqual(found.map((a) => [a.id, a.kind]).sort(), [[foods, "company"], [talent, "agency"]].sort());
  // Someone hiring for themselves is never in lookup; they find their account among their own.
  const mine = await call(api.base, "/v1/accounts", { token });
  assert.equal(mine.status, 200);
  const kinds = new Map(mine.body.data.map((a: { id: string; kind: string }) => [a.id, a.kind]));
  assert.equal(kinds.get(person), "individual");
  assert.equal(kinds.get(foods), "company");
  assert.equal(kinds.get(talent), "agency");
});

test("a work email, a website or a domain finds the accounts at that domain first", async () => {
  for (const q of [`ada@${tag}FOODS.ng`, `https://www.${tag}foods.ng/jobs`, `${tag}foods.ng`]) {
    const found = await lookup(q);
    assert.deepEqual(found.map((a) => a.id), [sameDomain, foods], q);
  }
  // A name that merely contains the domain's first part comes after the domain matches.
  const kitchen = await agency(`The ${tag}foods Kitchen`);
  assert.deepEqual((await lookup(`${tag}foods.ng`)).map((a) => a.id), [sameDomain, foods, kitchen]);
  // An email at a shared provider says nothing about the employer.
  assert.deepEqual(await lookup(`${tag}@gmail.com`), []);
});

test("only active accounts appear", async () => {
  await db.hiringAccount.update({ where: { id: talent }, data: { status: "suspended" } });
  try {
    assert.deepEqual((await lookup(`${tag} talent`)).map((a) => a.id), []);
  } finally {
    await db.hiringAccount.update({ where: { id: talent }, data: { status: "active" } });
  }
  assert.deepEqual((await lookup(`${tag} talent`)).map((a) => a.id), [talent]);
});

test("% and _ match only themselves, and there are at most 10 results", async () => {
  const odd = await agency(`${tag} 100%_Sure`);
  assert.deepEqual((await lookup("0%_s")).map((a) => a.id), [odd]);
  assert.deepEqual(await lookup(`${tag} 1_0`), [], "_ is not any letter");
  assert.deepEqual(await lookup(`${tag} %Sure`), [], "% is not any text");

  const batch = await db.hiringAccount.createManyAndReturn({
    data: Array.from({ length: LOOKUP_LIMIT + 2 }, (_, i) => ({ kind: "agency" as const, name: `${tag} Batch ${i}` })),
    select: { id: true },
  });
  accountIds.push(...batch.map((a) => a.id));
  assert.equal((await lookup(`${tag} batch`)).length, LOOKUP_LIMIT);
});

test("lookup needs a signed-in user and a query of 2 characters or more", async () => {
  assert.equal((await call(api.base, `/v1/accounts/lookup?q=${tag}`)).status, 401);
  for (const q of ["", "?q=", "?q=%20a%20", `?q=${"a".repeat(201)}`]) {
    const res = await call(api.base, `/v1/accounts/lookup${q}`, { token });
    assert.equal(res.status, 400, q);
    assert.equal(res.body.error.code, "VALIDATION_FAILED");
  }
});
