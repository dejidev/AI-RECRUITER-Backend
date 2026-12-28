import assert from "node:assert/strict";
import { after, test } from "node:test";
import { db } from "../src/lib/db.js";
import { signAccessToken } from "../src/lib/tokens.js";
import { errorBody } from "../src/schemas/common.schema.js";
import { meBody } from "../src/schemas/me.schema.js";
import { call, signedInUser, startApi, testEmails } from "./api.js";

// The sign-in check every signed-in route uses, and GET and PATCH /v1/me. Through the
// real app and the test database; every user here is deleted after.

const api = startApi();
const emails = testEmails("me");

after(async () => {
  await api.close();
  await db.user.deleteMany({ where: { email: { in: emails.all } } });
  await db.$disconnect();
});

const getMe = (token?: string, headers?: Record<string, string>) => call(api.base, "/v1/me", { token, headers });
const patchMe = (token: string, body: unknown) => call(api.base, "/v1/me", { method: "PATCH", token, body });

function assertUnauthenticated(res: Awaited<ReturnType<typeof call>>, wwwAuthenticate: string) {
  assert.equal(res.status, 401);
  assert.equal(res.body.error.code, "UNAUTHENTICATED");
  assert.ok(errorBody.safeParse(res.body).success);
  assert.equal(res.headers.get("www-authenticate"), wwwAuthenticate);
}

test("GET /v1/me returns the signed-in user", async () => {
  const me = await signedInUser(api.base, emails);
  const res = await getMe(me.accessToken);
  assert.equal(res.status, 200);
  assert.ok(meBody.safeParse(res.body).success, "matches the API docs");
  assert.equal(res.body.id, me.userId);
  assert.equal(res.body.email, me.email);
  assert.equal(res.body.name, "Ada Obi");
  assert.equal(res.body.phone, null);
});

test("no token, a junk token or a token in the wrong place answers 401", async () => {
  const me = await signedInUser(api.base, emails);
  assertUnauthenticated(await getMe(), "Bearer");
  assertUnauthenticated(await getMe("junk"), 'Bearer error="invalid_token"');
  assertUnauthenticated(await getMe(`${me.accessToken}x`), 'Bearer error="invalid_token"');
  assertUnauthenticated(await getMe(undefined, { Authorization: me.accessToken }), 'Bearer error="invalid_token"');
  assertUnauthenticated(await getMe(undefined, { Authorization: `Basic ${me.accessToken}` }), 'Bearer error="invalid_token"');
});

test("a valid token stops working at once when its session ends, expires or belongs to someone else", async () => {
  const me = await signedInUser(api.base, emails);
  const other = await signedInUser(api.base, emails);

  // A token naming one user with another user's session.
  const mixed = signAccessToken({ userId: me.userId, sessionId: other.sessionId, staff: false });
  assertUnauthenticated(await getMe(mixed), 'Bearer error="invalid_token"');

  await db.session.update({ where: { id: me.sessionId }, data: { expiresAt: new Date(Date.now() - 1000) } });
  assertUnauthenticated(await getMe(me.accessToken), 'Bearer error="invalid_token"');

  assert.equal((await getMe(other.accessToken)).status, 200);
  await db.session.delete({ where: { id: other.sessionId } });
  assertUnauthenticated(await getMe(other.accessToken), 'Bearer error="invalid_token"');
});

test("a suspended or banned account can't use its sessions", async () => {
  const me = await signedInUser(api.base, emails);
  for (const status of ["suspended", "banned"] as const) {
    await db.user.update({ where: { id: me.userId }, data: { status } });
    const res = await getMe(me.accessToken);
    assert.equal(res.status, 403);
    assert.equal(res.body.error.code, "ACCOUNT_DISABLED");
  }
  await db.user.update({ where: { id: me.userId }, data: { status: "active" } });
  assert.equal((await getMe(me.accessToken)).status, 200);
});

test("PATCH /v1/me changes the name and phone number, and leaves out fields alone", async () => {
  const me = await signedInUser(api.base, emails);

  const both = await patchMe(me.accessToken, { name: "  Ada Obi-Okafor ", phone: "+2348012345678" });
  assert.equal(both.status, 200);
  assert.ok(meBody.safeParse(both.body).success, "matches the API docs");
  assert.equal(both.body.name, "Ada Obi-Okafor");
  assert.equal(both.body.phone, "+2348012345678");

  const nameOnly = await patchMe(me.accessToken, { name: "Ada" });
  assert.equal(nameOnly.body.phone, "+2348012345678", "phone unchanged");

  const cleared = await patchMe(me.accessToken, { phone: null });
  assert.equal(cleared.body.phone, null);
  assert.equal(cleared.body.name, "Ada", "name unchanged");

  const saved = await db.user.findUniqueOrThrow({ where: { id: me.userId } });
  assert.equal(saved.name, "Ada");
  assert.equal(saved.phone, null);
});

test("PATCH /v1/me refuses bad phones, empty names, no fields, other fields, and no sign-in", async () => {
  const me = await signedInUser(api.base, emails);
  for (const body of [{ phone: "08012345678" }, { name: "  " }, {}, { email: "new@test.example" }, { name: "Ada", kind: "staff" }]) {
    const res = await patchMe(me.accessToken, body);
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.equal(res.body.error.code, "VALIDATION_FAILED");
  }
  const unsigned = await call(api.base, "/v1/me", { method: "PATCH", body: { name: "Ada" } });
  assert.equal(unsigned.status, 401);

  const saved = await db.user.findUniqueOrThrow({ where: { id: me.userId } });
  assert.equal(saved.name, "Ada Obi");
  assert.equal(saved.email, me.email);
  assert.equal(saved.kind, "member");
});
