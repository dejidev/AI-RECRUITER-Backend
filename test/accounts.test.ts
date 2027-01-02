import assert from "node:assert/strict";
import { after, test } from "node:test";
import { db } from "../src/lib/db.js";
import { accountBody, accountListBody } from "../src/schemas/accounts.schema.js";
import { MAX_OWNED_ACCOUNTS } from "../src/services/accounts.service.js";
import { call, signedInUser, startApi, testEmails } from "./api.js";
import { deleteTestRoles, staffUser } from "./staff.js";

// Hiring accounts: creating the three kinds, listing yours, reading one.

const api = startApi();
const emails = testEmails("accounts");
const accountIds: string[] = [];

after(async () => {
  await api.close();
  await db.hiringAccount.deleteMany({ where: { id: { in: accountIds } } });
  await db.user.deleteMany({ where: { email: { in: emails.all } } });
  await deleteTestRoles();
  await db.$disconnect();
});

async function create(accessToken: string, body: Record<string, unknown>) {
  const res = await call(api.base, "/v1/accounts", { token: accessToken, body });
  if (res.status === 201) accountIds.push(res.body.id);
  return res;
}

test("each kind can be created, and the creator becomes its owner", async () => {
  const user = await signedInUser(api.base, emails);
  const company = await create(user.accessToken, {
    kind: "company",
    name: "  Acme Foods ",
    website: "www.Acme-Foods.com.ng/about",
    industry: "Food and drink",
    size: "51-200",
    location: "Ikeja, Lagos",
    about: "We make snacks.",
  });
  assert.equal(company.status, 201);
  assert.ok(accountBody.safeParse(company.body).success, JSON.stringify(company.body));
  assert.match(company.body.slug, /^acme-foods(-\d+)?$/, "its address on the job board, from the name");
  assert.deepEqual(
    { ...company.body, id: undefined, slug: undefined, createdAt: undefined },
    {
      id: undefined,
      kind: "company",
      name: "Acme Foods",
      slug: undefined,
      website: "https://www.acme-foods.com.ng/about",
      domain: "acme-foods.com.ng",
      industry: "Food and drink",
      size: "51-200",
      location: "Ikeja, Lagos",
      about: "We make snacks.",
      logoUrl: null,
      verification: "unverified",
      verifiedAt: null,
      status: "active",
      createdAt: undefined,
      role: "owner",
    },
  );

  const agency = await create(user.accessToken, { kind: "agency", name: "TalentBridge", website: "instagram.com/talentbridge" });
  assert.equal(agency.status, 201);
  assert.equal(agency.body.website, "https://instagram.com/talentbridge", "a shared platform is kept as a link");
  assert.equal(agency.body.domain, null, "but gives no domain");

  const individual = await create(user.accessToken, { kind: "individual", name: "Ada Obi", location: "Yaba, Lagos", about: "" });
  assert.equal(individual.status, 201);
  assert.equal(individual.body.about, null, "empty text means none");
  assert.equal(individual.body.website, null);

  const mine = await call(api.base, "/v1/accounts", { token: user.accessToken });
  assert.equal(mine.status, 200);
  assert.ok(accountListBody.safeParse(mine.body).success);
  assert.deepEqual(
    mine.body.data.map((a: { id: string; role: string }) => [a.id, a.role]),
    [company, agency, individual].map((a) => [a.body.id, "owner"]),
  );
  for (const account of [company, agency, individual]) {
    const one = await call(api.base, `/v1/accounts/${account.body.id}`, { token: user.accessToken });
    assert.deepEqual(one.body, account.body);
  }
  const owners = await db.membership.findMany({ where: { accountId: company.body.id } });
  assert.deepEqual(
    owners.map((m) => [m.userId, m.role]),
    [[user.userId, "owner"]],
  );
});

test("a hiring account answers 404 to anyone not in it", async () => {
  const owner = await signedInUser(api.base, emails);
  const other = await signedInUser(api.base, emails);
  const account = await create(owner.accessToken, { kind: "company", name: "Private Ltd" });
  const res = await call(api.base, `/v1/accounts/${account.body.id}`, { token: other.accessToken });
  assert.equal(res.status, 404);
  const missing = await call(api.base, "/v1/accounts/0193f8c4-7a1e-7c3b-9d2e-4f5a6b7c8d9e", { token: other.accessToken });
  assert.deepEqual(missing.body.error.message, res.body.error.message, "the same as one that doesn't exist");
  assert.equal((await call(api.base, `/v1/accounts/not-an-id`, { token: other.accessToken })).status, 400);
  assert.equal((await call(api.base, `/v1/accounts/${account.body.id}`)).status, 401);
  assert.deepEqual((await call(api.base, "/v1/accounts", { token: other.accessToken })).body, { data: [] });
});

test("each kind's profile is checked", async () => {
  const user = await signedInUser(api.base, emails);
  const refused = [
    { kind: "company" },
    { kind: "company", name: "   " },
    { kind: "company", name: "x".repeat(101) },
    { kind: "company", name: "Acme", website: "not a website" },
    { kind: "company", name: "Acme", website: "ftp://acme.ng" },
    { kind: "company", name: "Acme", size: "huge" },
    { kind: "company", name: "Acme", about: "x".repeat(5001) },
    { kind: "agency", name: "Acme", logoUrl: "https://acme.ng/logo.png" },
    { kind: "individual", name: "Ada", website: "ada.ng" },
    { kind: "individual", name: "Ada", industry: "Homes" },
    { kind: "individual", name: "Ada", about: "x".repeat(501) },
    { kind: "charity", name: "Acme" },
    { name: "Acme" },
  ];
  for (const body of refused) {
    const res = await create(user.accessToken, body);
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.equal(res.body.error.code, "VALIDATION_FAILED");
  }
  assert.deepEqual((await call(api.base, "/v1/accounts", { token: user.accessToken })).body, { data: [] });
});

test("staff can't create hiring accounts, and nobody owns more than 5", async () => {
  const staff = await staffUser(api.base, emails, { superAdmin: true });
  const refused = await create(staff.accessToken, { kind: "company", name: "Staff Co" });
  assert.equal(refused.status, 403);

  const user = await signedInUser(api.base, emails);
  for (let i = 1; i <= MAX_OWNED_ACCOUNTS; i++) {
    assert.equal((await create(user.accessToken, { kind: "company", name: `Company ${i}` })).status, 201);
  }
  const sixth = await create(user.accessToken, { kind: "individual", name: "Ada" });
  assert.equal(sixth.status, 409);
});

test("the database keeps hiring accounts and owners valid", async () => {
  const owner = await signedInUser(api.base, emails);
  const other = await signedInUser(api.base, emails);
  const account = await create(owner.accessToken, { kind: "company", name: "Valid Ltd", website: "valid.ng" });
  const id: string = account.body.id;
  await assert.rejects(db.membership.create({ data: { accountId: id, userId: other.userId, role: "owner" } }), "one owner");
  await db.membership.create({ data: { accountId: id, userId: other.userId, role: "admin" } });
  await assert.rejects(db.membership.create({ data: { accountId: id, userId: other.userId, role: "team_member" } }), "one membership each");

  await assert.rejects(db.hiringAccount.update({ where: { id }, data: { kind: "individual" } }), "individuals have no website");
  await assert.rejects(db.hiringAccount.update({ where: { id }, data: { website: null } }), "a domain needs a website");
  await assert.rejects(db.hiringAccount.update({ where: { id }, data: { domain: "Not A Domain" } }));
  await assert.rejects(db.hiringAccount.update({ where: { id }, data: { size: "lots" } }));
  await assert.rejects(db.hiringAccount.update({ where: { id }, data: { name: " Valid Ltd" } }), "trimmed");
  await assert.rejects(db.hiringAccount.update({ where: { id }, data: { location: "" } }), "empty means null");

  await db.user.delete({ where: { id: other.userId } });
  assert.equal(await db.membership.count({ where: { accountId: id } }), 1, "a deleted user's memberships go with them");
});

test("owners and admins update the profile; other members can't", async () => {
  const owner = await signedInUser(api.base, emails);
  const account = await create(owner.accessToken, { kind: "company", name: "Old Name", website: "old.ng", size: "1-10" });
  const id: string = account.body.id;
  const patch = (accessToken: string, body: unknown) => call(api.base, `/v1/accounts/${id}`, { method: "PATCH", token: accessToken, body });

  const res = await patch(owner.accessToken, { name: "New Name", website: "https://www.new.ng", industry: "Retail" });
  assert.equal(res.status, 200);
  assert.equal(res.body.name, "New Name");
  assert.equal(res.body.domain, "new.ng", "the domain follows the website");
  assert.equal(res.body.size, "1-10", "fields not sent stay");
  assert.equal(res.body.role, "owner");

  const cleared = await patch(owner.accessToken, { website: null, size: null });
  assert.deepEqual([cleared.body.website, cleared.body.domain, cleared.body.size], [null, null, null]);
  assert.equal((await patch(owner.accessToken, { name: null })).status, 400, "the name can't be cleared");
  assert.equal((await patch(owner.accessToken, { kind: "agency" })).status, 400, "nor the kind changed");

  const roles = ["admin", "lead_hiring_manager", "team_member"] as const;
  const members = await Promise.all(roles.map(() => signedInUser(api.base, emails)));
  await db.membership.createMany({ data: members.map((m, i) => ({ accountId: id, userId: m.userId, role: roles[i] ?? "team_member" })) });
  const [admin, lead, teamMember] = members;
  const byAdmin = await patch(admin?.accessToken ?? "", { location: "Abuja" });
  assert.equal(byAdmin.status, 200);
  assert.equal(byAdmin.body.role, "admin");
  for (const member of [lead, teamMember]) {
    assert.equal((await patch(member?.accessToken ?? "", { location: "Kano" })).status, 403);
    assert.equal((await call(api.base, `/v1/accounts/${id}`, { token: member?.accessToken })).status, 200, "but can read it");
  }
  const outsider = await signedInUser(api.base, emails);
  assert.equal((await patch(outsider.accessToken, { location: "Kano" })).status, 404);
  const row = await db.hiringAccount.findUniqueOrThrow({ where: { id } });
  assert.equal(row.location, "Abuja");
});

test("an individual's profile takes only its own fields", async () => {
  const user = await signedInUser(api.base, emails);
  const account = await create(user.accessToken, { kind: "individual", name: "Ada Obi" });
  const patch = (body: unknown) => call(api.base, `/v1/accounts/${account.body.id}`, { method: "PATCH", token: user.accessToken, body });
  const res = await patch({ about: "Looking for a driver in Yaba.", location: "Yaba, Lagos" });
  assert.equal(res.status, 200);
  assert.equal(res.body.about, "Looking for a driver in Yaba.");
  for (const body of [{ website: "ada.ng" }, { size: "1-10" }, { about: "x".repeat(501) }]) {
    assert.equal((await patch(body)).status, 400, JSON.stringify(body));
  }
});
