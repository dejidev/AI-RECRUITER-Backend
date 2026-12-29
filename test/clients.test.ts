import assert from "node:assert/strict";
import { after, test } from "node:test";
import { db } from "../src/lib/db.js";
import { clientBody, clientListBody } from "../src/schemas/clients.schema.js";
import { MAX_CLIENTS } from "../src/services/clients.service.js";
import { call, signedInUser, startApi, testEmails } from "./api.js";
import { ownerWithCompany, signedInMember } from "./team.js";

// An agency's clients: who sees and manages them, unique names, and the limit.

const api = startApi();
const emails = testEmails("clients");
const accountIds: string[] = [];

after(async () => {
  await api.close();
  await db.hiringAccount.deleteMany({ where: { id: { in: accountIds } } });
  await db.user.deleteMany({ where: { email: { in: emails.all } } });
  await db.$disconnect();
});

const clientsOf = (accountId: string) => `/v1/accounts/${accountId}/clients`;

test("leads and above manage an agency's clients, every member sees them, and names are unique in any case", async () => {
  const owner = await signedInUser(api.base, emails);
  const agency = await call(api.base, "/v1/accounts", { token: owner.accessToken, body: { kind: "agency", name: "Talent Bridge" } });
  assert.equal(agency.status, 201);
  const accountId = agency.body.id as string;
  accountIds.push(accountId);
  const lead = await signedInMember(api.base, emails, accountId, "lead_hiring_manager");
  const member = await signedInMember(api.base, emails, accountId, "team_member");

  const company = await ownerWithCompany(api.base, emails, accountIds);
  const notAgency = await call(api.base, clientsOf(company.accountId), { token: company.owner.accessToken, body: { name: "Acme" } });
  assert.equal(notAgency.status, 409);
  assert.match(notAgency.body.error.message, /Only agencies have clients/);

  assert.equal((await call(api.base, clientsOf(accountId), { token: member.accessToken, body: { name: "Acme" } })).status, 403);
  const added = await call(api.base, clientsOf(accountId), {
    token: lead.accessToken,
    body: { name: "  Dangote Cement ", website: "dangote.com", industry: "Manufacturing", confidential: true },
  });
  assert.equal(added.status, 201, JSON.stringify(added.body));
  clientBody.parse(added.body);
  assert.equal(added.body.name, "Dangote Cement");
  assert.equal(added.body.website, "https://dangote.com/");
  assert.equal(added.body.confidential, true);

  const twin = await call(api.base, clientsOf(accountId), { token: owner.accessToken, body: { name: "DANGOTE cement" } });
  assert.equal(twin.status, 409);
  assert.match(twin.body.error.message, /client with this name already/);
  const zenith = await call(api.base, clientsOf(accountId), { token: owner.accessToken, body: { name: "Access Holdings" } });
  assert.equal(zenith.status, 201);
  assert.equal(zenith.body.confidential, false);
  assert.equal(zenith.body.about, null);

  const list = await call(api.base, clientsOf(accountId), { token: member.accessToken });
  assert.equal(list.status, 200);
  clientListBody.parse(list.body);
  assert.deepEqual(list.body.data.map((c: { name: string }) => c.name), ["Access Holdings", "Dangote Cement"]);

  const path = `${clientsOf(accountId)}/${zenith.body.id}`;
  assert.equal((await call(api.base, path, { method: "PATCH", token: lead.accessToken, body: { name: "dangote CEMENT" } })).status, 409);
  const changed = await call(api.base, path, {
    method: "PATCH",
    token: lead.accessToken,
    body: { about: " A bank. ", confidential: true, website: "https://access.ng" },
  });
  assert.equal(changed.status, 200, JSON.stringify(changed.body));
  assert.equal(changed.body.name, "Access Holdings");
  assert.equal(changed.body.about, "A bank.");
  assert.equal(changed.body.confidential, true);
  const cleared = await call(api.base, path, { method: "PATCH", token: lead.accessToken, body: { website: null, about: "" } });
  assert.equal(cleared.body.website, null);
  assert.equal(cleared.body.about, null);

  // Another account's client is a 404, as is a member of another account.
  const elsewhere = `${clientsOf(company.accountId)}/${zenith.body.id}`;
  assert.equal((await call(api.base, elsewhere, { method: "PATCH", token: lead.accessToken, body: { about: "x" } })).status, 404);
  assert.equal((await call(api.base, clientsOf(accountId), { token: company.owner.accessToken })).status, 404);

  assert.equal((await call(api.base, path, { method: "DELETE", token: member.accessToken })).status, 403);
  assert.equal((await call(api.base, path, { method: "DELETE", token: lead.accessToken })).status, 204);
  assert.equal((await call(api.base, path, { method: "DELETE", token: lead.accessToken })).status, 404);
  assert.deepEqual((await call(api.base, clientsOf(accountId), { token: owner.accessToken })).body.data.map((c: { name: string }) => c.name), [
    "Dangote Cement",
  ]);

  // At most 500.
  await db.agencyClient.createMany({ data: Array.from({ length: MAX_CLIENTS - 1 }, (_, i) => ({ accountId, name: `Client ${i}` })) });
  const full = await call(api.base, clientsOf(accountId), { token: owner.accessToken, body: { name: "One more" } });
  assert.equal(full.status, 409);
  assert.match(full.body.error.message, /at most 500 clients/);
});
