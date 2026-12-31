import assert from "node:assert/strict";
import { after, test } from "node:test";
import { db } from "../src/lib/db.js";
import { DEFAULT_STAGES } from "../src/lib/pipeline.js";
import { jobStageListBody } from "../src/schemas/stages.schema.js";
import { call, startApi, testEmails } from "./api.js";
import { ownerWithCompany, signedInMember } from "./team.js";

// Each job's own stages: a copy of the account's template, and the rules the database keeps.

const api = startApi();
const emails = testEmails("stages");
const accountIds: string[] = [];

after(async () => {
  await api.close();
  await db.hiringAccount.deleteMany({ where: { id: { in: accountIds } } });
  await db.user.deleteMany({ where: { email: { in: emails.all } } });
  await db.$disconnect();
});

const jobsPath = (accountId: string) => `/v1/accounts/${accountId}/jobs`;
const stagesPath = (accountId: string, jobId: string) => `${jobsPath(accountId)}/${jobId}/stages`;
const A_V7_ID = "0193f8c4-7a1e-7c3b-9d2e-4f5a6b7c8d9e";

async function newJob(accountId: string, token: string, title = "Accountant") {
  const res = await call(api.base, jobsPath(accountId), { token, body: { title } });
  assert.equal(res.status, 201);
  return res.body.id as string;
}

async function stagesOf(accountId: string, jobId: string, token: string) {
  const res = await call(api.base, stagesPath(accountId, jobId), { token });
  assert.equal(res.status, 200);
  return jobStageListBody.parse(res.body).data;
}

const named = (stages: { name: string; type: string; scheduling: string | null }[]) =>
  stages.map(({ name, type, scheduling }) => ({ name, type, scheduling }));

test("a new job copies the account's template; changing the template later doesn't change it", async () => {
  const { owner, accountId } = await ownerWithCompany(api.base, emails, accountIds);
  const token = owner.accessToken;

  const before = await newJob(accountId, token);
  assert.deepEqual(
    named(await stagesOf(accountId, before, token)),
    DEFAULT_STAGES.map((s) => ({ ...s, scheduling: s.type === "interview" ? "fixed_time" : null })),
    "the defaults, interviews at a fixed time",
  );

  const template = [
    { name: "Applied", type: "applied" },
    { name: "Phone screen", type: "screening" },
    { name: "Panel interview", type: "interview" },
    { name: "Final interview", type: "interview" },
    { name: "Hired", type: "hired" },
    { name: "Not a fit", type: "rejected" },
    { name: "Withdrew", type: "withdrawn" },
  ];
  const put = await call(api.base, `/v1/accounts/${accountId}/pipeline-template`, { method: "PUT", token, body: { stages: template } });
  assert.equal(put.status, 200);

  const afterwards = await newJob(accountId, token, "Cashier");
  const copied = await stagesOf(accountId, afterwards, token);
  assert.deepEqual(
    named(copied),
    template.map((s) => ({ ...s, scheduling: s.type === "interview" ? "fixed_time" : null })),
  );
  assert.equal(new Set(copied.map((s) => s.id)).size, copied.length, "every stage has its own id");

  const again = await call(api.base, `/v1/accounts/${accountId}/pipeline-template`, {
    method: "PUT",
    token,
    body: { stages: [template[0], { name: "Offer", type: "offer" }, ...template.slice(-3)] },
  });
  assert.equal(again.status, 200);
  assert.deepEqual(await stagesOf(accountId, afterwards, token), copied, "the job keeps its own copy");
  assert.equal((await stagesOf(accountId, before, token)).length, DEFAULT_STAGES.length);
});

test("only those who can see a job list its stages", async () => {
  const { owner, accountId } = await ownerWithCompany(api.base, emails, accountIds);
  const lead = await signedInMember(api.base, emails, accountId, "lead_hiring_manager");
  const otherLead = await signedInMember(api.base, emails, accountId, "lead_hiring_manager");
  const member = await signedInMember(api.base, emails, accountId, "team_member");
  const admin = await signedInMember(api.base, emails, accountId, "admin");
  const jobId = await newJob(accountId, lead.accessToken);

  for (const who of [lead, admin, owner]) {
    assert.equal((await stagesOf(accountId, jobId, who.accessToken)).length, DEFAULT_STAGES.length);
  }
  for (const who of [otherLead, member]) {
    const res = await call(api.base, stagesPath(accountId, jobId), { token: who.accessToken });
    assert.equal(res.status, 404, "another lead's job, as if it didn't exist");
    assert.equal(res.body.error.code, "NOT_FOUND");
  }
  assert.equal((await call(api.base, stagesPath(accountId, A_V7_ID), { token: owner.accessToken })).status, 404);
  assert.equal((await call(api.base, stagesPath(accountId, "not-an-id"), { token: owner.accessToken })).status, 400);
  assert.equal((await call(api.base, stagesPath(accountId, jobId))).status, 401);
});

test("the database keeps a job's stages within the rules", async () => {
  const { owner, accountId } = await ownerWithCompany(api.base, emails, accountIds);
  const jobId = await newJob(accountId, owner.accessToken);
  const rows = await db.jobStage.findMany({ where: { jobId }, orderBy: { position: "asc" } });
  const at = (position: number) => rows[position]!.id;
  const move = (id: string, position: number) => db.jobStage.update({ where: { id }, data: { position } });
  // Positions are checked when the transaction ends, so stages can swap places.
  const swap = (a: number, b: number) => db.$transaction([move(at(a), b), move(at(b), a)]);

  await swap(1, 2);
  await swap(1, 2);
  await assert.rejects(db.jobStage.delete({ where: { id: at(3) } }), /numbered from 0 with no gaps/);
  await db.$transaction([
    db.jobStage.delete({ where: { id: at(3) } }),
    db.jobStage.updateMany({ where: { jobId, position: { gt: 3 } }, data: { position: { decrement: 1 } } }),
  ]);
  assert.equal(await db.jobStage.count({ where: { jobId } }), DEFAULT_STAGES.length - 1, "a stage deleted, the rest renumbered");

  const now = await db.jobStage.findMany({ where: { jobId }, orderBy: { position: "asc" } });
  const id = (position: number) => now[position]!.id;
  const swapNow = (a: number, b: number) => db.$transaction([move(id(a), b), move(id(b), a)]);
  await assert.rejects(swapNow(0, 1), /the one applied stage comes first/);
  await assert.rejects(swapNow(4, 5), /hired, rejected and withdrawn come last/, "the offer after hired");
  await assert.rejects(
    db.jobStage.create({ data: { jobId, position: now.length, name: "Extra", type: "other" } }),
    /hired, rejected and withdrawn come last/,
  );
  await assert.rejects(
    db.jobStage.deleteMany({ where: { jobId, type: { notIn: ["applied", "hired", "rejected"] } } }),
    /4 to 20 stages/,
  );
  await assert.rejects(db.jobStage.update({ where: { id: id(1) }, data: { type: "other" } }), /type and job never change/);
  const interview = now.find((s) => s.type === "interview")!;
  await assert.rejects(db.jobStage.update({ where: { id: interview.id }, data: { scheduling: null } }), "interviews say how they're scheduled");
  await assert.rejects(db.jobStage.update({ where: { id: id(1) }, data: { scheduling: "pick_slot" } }), "and only interviews");
  await assert.rejects(db.jobStage.update({ where: { id: id(1) }, data: { name: "applied" } }), "names unique in any case");
  await assert.rejects(db.jobStage.update({ where: { id: id(1) }, data: { name: " Screened" } }), "trimmed names");
  assert.equal(await db.jobStage.count({ where: { jobId } }), DEFAULT_STAGES.length - 1, "nothing changed");

  await db.job.delete({ where: { id: jobId } });
  assert.equal(await db.jobStage.count({ where: { jobId } }), 0, "a deleted job takes its stages with it");
});
