import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Request, Response } from "express";
import { after, test } from "node:test";
import { db } from "../src/lib/db.js";
import { HttpError } from "../src/lib/http.js";
import { ALL_PERMISSIONS } from "../src/lib/permissions.js";
import { requireStaff } from "../src/middleware/staff.js";
import { permissionsBody, staffMeBody } from "../src/schemas/admin.schema.js";
import { type StaffNeed, SUPER_ADMIN } from "../src/services/staff.service.js";
import { call, signedInUser, startApi, testEmails } from "./api.js";
import { deleteTestRoles, staffUser, TEST_ROLE_PREFIX, turnOnTwoStep } from "./staff.js";

// Staff and their permissions: who may use /v1/admin, and requireStaff's checks.

const api = startApi();
const emails = testEmails("staff");

after(async () => {
  await api.close();
  await db.user.deleteMany({ where: { email: { in: emails.all } } });
  await deleteTestRoles();
  await db.$disconnect();
});

const adminMe = (accessToken?: string) => call(api.base, "/v1/admin/me", { token: accessToken });
const permissions = (accessToken: string) => call(api.base, "/v1/admin/permissions", { token: accessToken });

/** Runs requireStaff(need) as a route would for this user: "allowed", or the error it throws. */
async function check(userId: string, need?: StaffNeed): Promise<"allowed" | HttpError> {
  const user = await db.user.findUniqueOrThrow({ where: { id: userId } });
  const req = { auth: { userId, sessionId: randomUUID(), staff: user.kind === "staff", user } } as unknown as Request;
  try {
    let allowed = false;
    await requireStaff(need)(req, {} as Response, () => (allowed = true));
    assert.ok(allowed, "requireStaff neither threw nor called next");
    return "allowed";
  } catch (err) {
    if (err instanceof HttpError) return err;
    throw err;
  }
}

function assertRefused(result: "allowed" | HttpError, code = "FORBIDDEN") {
  assert.ok(result instanceof HttpError, "refused");
  assert.equal(result.status, 403);
  assert.equal(result.code, code);
}

test("a permission check blocks a staff member without the permission", async () => {
  const support = await staffUser(api.base, emails, { permissions: ["users.read", "users.support"] });
  assert.equal(await check(support.userId, "users.read"), "allowed");
  assert.equal(await check(support.userId, "users.support"), "allowed");
  assertRefused(await check(support.userId, "users.manage"));
  assertRefused(await check(support.userId, "billing.refund"));
  assert.equal(await check(support.userId), "allowed", "routes for any staff member");
  assertRefused(await check(support.userId, SUPER_ADMIN));
  const refused = await permissions(support.accessToken);
  assert.equal(refused.status, 403);
  assert.equal(refused.body.error.code, "FORBIDDEN");

  const superAdmin = await staffUser(api.base, emails, { superAdmin: true });
  for (const permission of ALL_PERMISSIONS) assert.equal(await check(superAdmin.userId, permission), "allowed", permission);
  assert.equal(await check(superAdmin.userId, SUPER_ADMIN), "allowed");
  const list = await permissions(superAdmin.accessToken);
  assert.equal(list.status, 200);
  assert.ok(permissionsBody.safeParse(list.body).success);
  assert.deepEqual(
    list.body.permissions.map((p: { name: string }) => p.name),
    ALL_PERMISSIONS,
  );
});

test("members can't use admin routes, even with a staff profile", async () => {
  assert.equal((await adminMe()).status, 401);
  const member = await signedInUser(api.base, emails);
  const res = await adminMe(member.accessToken);
  assert.equal(res.status, 403);
  assert.equal(res.body.error.code, "FORBIDDEN");

  // Being staff takes both the kind and the profile.
  await db.staffProfile.create({ data: { userId: member.userId, superAdmin: true } });
  assertRefused(await check(member.userId, "users.read"));
  assert.equal((await adminMe(member.accessToken)).status, 403);
});

test("staff can't use admin routes until two-step verification is on", async () => {
  const staff = await staffUser(api.base, emails, { permissions: ["users.read"], twoStep: false });
  const res = await adminMe(staff.accessToken);
  assert.equal(res.status, 403);
  assert.equal(res.body.error.code, "TWO_STEP_REQUIRED");
  assertRefused(await check(staff.userId, "users.read"), "TWO_STEP_REQUIRED");

  await turnOnTwoStep(api.base, staff.accessToken);
  const allowed = await adminMe(staff.accessToken);
  assert.equal(allowed.status, 200);
  assert.deepEqual(allowed.body, {
    userId: staff.userId,
    superAdmin: false,
    role: { id: staff.role?.id, name: staff.role?.name },
    permissions: ["users.read"],
  });
});

test("GET /v1/admin/me lists the role's permissions as they are now", async () => {
  const staff = await staffUser(api.base, emails, { permissions: ["jobs.moderate", "users.read", "old.permission"] });
  const first = await adminMe(staff.accessToken);
  assert.ok(staffMeBody.safeParse(first.body).success);
  assert.deepEqual(first.body.permissions, ["users.read", "jobs.moderate"], "in the code's order, without unknown names");

  await db.staffRole.update({ where: { id: staff.role!.id }, data: { permissions: ["billing.read"] } });
  assert.deepEqual((await adminMe(staff.accessToken)).body.permissions, ["billing.read"], "a role change works at once");
  await db.staffRole.update({ where: { id: staff.role!.id }, data: { permissions: [] } });
  assert.deepEqual((await adminMe(staff.accessToken)).body.permissions, []);
  assertRefused(await check(staff.userId, "billing.read"));

  const superAdmin = await staffUser(api.base, emails, { superAdmin: true });
  const body = (await adminMe(superAdmin.accessToken)).body;
  assert.deepEqual(body, { userId: superAdmin.userId, superAdmin: true, role: null, permissions: ALL_PERMISSIONS });
});

test("the database keeps staff roles and profiles valid", async () => {
  const staff = await staffUser(api.base, emails, { permissions: ["users.read"], twoStep: false });
  const name = () => TEST_ROLE_PREFIX + randomUUID();
  await assert.rejects(db.staffProfile.update({ where: { userId: staff.userId }, data: { roleId: null } }), "a role or super admin");
  await assert.rejects(db.staffRole.create({ data: { name: ` ${name()}`, permissions: [] } }), "a trimmed name");
  await assert.rejects(db.staffRole.create({ data: { name: "", permissions: [] } }), "a name");
  await assert.rejects(db.staffRole.create({ data: { name: name(), permissions: ["Users Read"] } }), "permission names' shape");
  await assert.rejects(db.staffRole.create({ data: { name: name(), permissions: [""] } }), "no empty names");
  await assert.rejects(
    db.$executeRaw`INSERT INTO "StaffRole" ("name", "permissions", "updatedAt") VALUES (${name()}, ARRAY['users.read', NULL], now())`,
    "no missing names",
  );
  await assert.rejects(
    db.$executeRaw`INSERT INTO "StaffRole" ("name", "permissions", "updatedAt") VALUES (${name()}, NULL, now())`,
    "a list, even if empty",
  );
  await assert.rejects(db.staffRole.delete({ where: { id: staff.role!.id } }), "a role in use stays");
  const unused = await db.staffRole.create({ data: { name: name(), permissions: ["users.read", "content.manage"] } });
  await db.staffRole.delete({ where: { id: unused.id } });
});
