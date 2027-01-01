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

const fieldOf = (res: { body: any }) => res.body?.error?.details?.[0]?.field as string | undefined;
const listOf = (res: { body: unknown }) => jobStageListBody.parse(res.body).data;

test("a job's lead and admins add, rename, schedule, reorder and delete its stages", async () => {
  const { accountId } = await ownerWithCompany(api.base, emails, accountIds);
  const lead = await signedInMember(api.base, emails, accountId, "lead_hiring_manager");
  const admin = await signedInMember(api.base, emails, accountId, "admin");
  const jobId = await newJob(accountId, lead.accessToken);
  const path = stagesPath(accountId, jobId);

  let res = await call(api.base, path, { token: lead.accessToken, body: { name: " Reference check ", type: "other" } });
  assert.equal(res.status, 201);
  let stages = listOf(res);
  assert.deepEqual(
    stages.map((s) => s.name),
    ["Applied", "AI screened", "Shortlisted", "Assessment", "Interview", "Offer", "Reference check", "Hired", "Rejected", "Withdrawn"],
    "just before hired, rejected and withdrawn unless placed",
  );

  res = await call(api.base, path, {
    token: admin.accessToken,
    body: { name: "Phone interview", type: "interview", scheduling: "pick_slot", position: 1 },
  });
  assert.equal(res.status, 201);
  stages = listOf(res);
  assert.deepEqual(stages[1], { id: stages[1]!.id, name: "Phone interview", type: "interview", scheduling: "pick_slot" });
  const byName = (name: string) => stages.find((s) => s.name === name)!;

  // Changes to one job's stages happen one at a time, so both land.
  const both = await Promise.all(
    ["Culture fit", "Trial day"].map((name) => call(api.base, path, { token: lead.accessToken, body: { name, type: "assessment", position: 2 } })),
  );
  assert.deepEqual(both.map((r) => r.status), [201, 201]);
  assert.equal((await stagesOf(accountId, jobId, lead.accessToken)).length, 13);

  res = await call(api.base, `${path}/${byName("Applied").id}`, { method: "PATCH", token: lead.accessToken, body: { name: "New" } });
  assert.equal(res.status, 200, "the fixed stages can be renamed");
  res = await call(api.base, `${path}/${byName("Interview").id}`, {
    method: "PATCH",
    token: lead.accessToken,
    body: { name: "Panel interview", scheduling: "pick_slot" },
  });
  assert.equal(res.status, 200);
  stages = listOf(res);
  assert.equal(stages[0]!.name, "New");
  assert.deepEqual(byName("Panel interview"), { id: byName("Panel interview").id, name: "Panel interview", type: "interview", scheduling: "pick_slot" });

  const order = [stages[0]!, ...stages.slice(1, -3).reverse(), ...stages.slice(-3)].map((s) => s.id);
  res = await call(api.base, `${path}/order`, { method: "PUT", token: lead.accessToken, body: { stageIds: order } });
  assert.equal(res.status, 200);
  assert.deepEqual(listOf(res).map((s) => s.id), order);
  assert.deepEqual((await stagesOf(accountId, jobId, lead.accessToken)).map((s) => s.id), order, "saved");

  const gone = byName("Reference check").id;
  res = await call(api.base, `${path}/${gone}`, { method: "DELETE", token: admin.accessToken });
  assert.equal(res.status, 204);
  assert.deepEqual(
    (await stagesOf(accountId, jobId, lead.accessToken)).map((s) => s.id),
    order.filter((id) => id !== gone),
    "the stages after it move up",
  );
});

test("changes to a job's stages keep the rules", async () => {
  const { owner, accountId } = await ownerWithCompany(api.base, emails, accountIds);
  const otherLead = await signedInMember(api.base, emails, accountId, "lead_hiring_manager");
  const member = await signedInMember(api.base, emails, accountId, "team_member");
  const token = owner.accessToken;
  const jobId = await newJob(accountId, token);
  const fullJob = await newJob(accountId, token, "Cashier");
  const path = stagesPath(accountId, jobId);
  const stages = await stagesOf(accountId, jobId, token);
  const ids = stages.map((s) => s.id);
  const [applied, screening] = stages as [(typeof stages)[0], (typeof stages)[0]];
  const [hired, rejected, withdrawn] = stages.slice(-3) as [typeof applied, typeof applied, typeof applied];
  const otherStage = (await stagesOf(accountId, fullJob, token))[1]!;

  for (const [body, field] of [
    [{ name: "Second applied", type: "applied" }, "type"],
    [{ name: "Hired again", type: "hired" }, "type"],
    [{ name: "Offer call", type: "offer", scheduling: "fixed_time" }, "scheduling"],
    [{ name: "ai SCREENED", type: "screening" }, "name"],
    [{ name: "  ", type: "other" }, "name"],
    [{ name: "x".repeat(41), type: "other" }, "name"],
    [{ name: "First", type: "other", position: 0 }, "position"],
    [{ name: "Last", type: "other", position: stages.length - 2 }, "position"],
  ] as const) {
    const res = await call(api.base, path, { token, body });
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.equal(fieldOf(res), field, JSON.stringify(body));
  }

  // Fill the other job to 20 stages.
  await db.$transaction([
    db.jobStage.updateMany({ where: { jobId: fullJob, type: { in: ["hired", "rejected", "withdrawn"] } }, data: { position: { increment: 11 } } }),
    db.jobStage.createMany({ data: Array.from({ length: 11 }, (_, i) => ({ jobId: fullJob, position: 6 + i, name: `Extra ${i}`, type: "other" as const })) }),
  ]);
  const tooMany = await call(api.base, stagesPath(accountId, fullJob), { token, body: { name: "One too many", type: "other" } });
  assert.equal(tooMany.status, 409);

  const patch = (stageId: string, body: object) => call(api.base, `${path}/${stageId}`, { method: "PATCH", token, body });
  assert.equal(fieldOf(await patch(screening.id, { scheduling: "pick_slot" })), "scheduling", "only interviews are scheduled");
  assert.equal(fieldOf(await patch(screening.id, { name: "HIRED" })), "name");
  assert.equal((await patch(screening.id, { type: "other" })).status, 400, "a stage's type never changes");
  assert.equal((await patch(otherStage.id, { name: "Moved" })).status, 404, "another job's stage");
  assert.equal((await patch(screening.id, { name: "ai screened" })).status, 200, "a stage can change the case of its own name");

  for (const [stageIds, why] of [
    [ids.slice(1), "one missing"],
    [[...ids.slice(0, -1), ids[1]], "one twice"],
    [[...ids.slice(0, -1), otherStage.id], "another job's stage"],
    [[ids[1], ids[0], ...ids.slice(2)], "applied moved"],
    [[...ids.slice(0, -3), withdrawn.id, hired.id, rejected.id], "hired, rejected and withdrawn reordered"],
  ] as const) {
    const res = await call(api.base, `${path}/order`, { method: "PUT", token, body: { stageIds } });
    assert.equal(res.status, 400, why);
    assert.equal(fieldOf(res), "stageIds", why);
  }

  for (const fixed of [applied, hired, rejected, withdrawn]) {
    assert.equal((await call(api.base, `${path}/${fixed.id}`, { method: "DELETE", token })).status, 409, fixed.name);
  }
  assert.equal((await call(api.base, `${path}/${otherStage.id}`, { method: "DELETE", token })).status, 404);

  const newStage = { name: "Reference check", type: "other" };
  assert.equal((await call(api.base, path, { token: member.accessToken, body: newStage })).status, 403, "team members don't change stages");
  assert.equal((await call(api.base, path, { token: otherLead.accessToken, body: newStage })).status, 404, "nor do other leads");
  assert.equal((await call(api.base, `${path}/${screening.id}`, { method: "DELETE", token: otherLead.accessToken })).status, 404);
  assert.deepEqual((await stagesOf(accountId, jobId, token)).map((s) => s.id), ids, "nothing else changed");
});

test("done when: a job's stages can be added, renamed, reordered and deleted, always within the rules", async () => {
  const { accountId } = await ownerWithCompany(api.base, emails, accountIds);
  const lead = await signedInMember(api.base, emails, accountId, "lead_hiring_manager");
  const token = lead.accessToken;
  const jobId = await newJob(accountId, token, "Store manager");
  const path = stagesPath(accountId, jobId);

  // The rules, checked after every change from what the database holds.
  async function rulesHold() {
    const rows = await db.jobStage.findMany({ where: { jobId }, orderBy: { position: "asc" } });
    assert.ok(rows.length >= 4 && rows.length <= 20, "4 to 20 stages");
    assert.deepEqual(rows.map((r) => r.position), rows.map((_, i) => i), "numbered from 0 with no gaps");
    assert.deepEqual(rows.map((r) => r.type === "applied"), rows.map((_, i) => i === 0), "the one applied stage first");
    assert.deepEqual(rows.slice(-3).map((r) => r.type).sort(), ["hired", "rejected", "withdrawn"], "hired, rejected and withdrawn last");
    assert.equal(new Set(rows.map((r) => r.name.toLowerCase())).size, rows.length, "names unique in any case");
    return rows;
  }
  const send = (method: string, sub: string, body?: object) => call(api.base, `${path}${sub}`, { method, token, body });
  await rulesHold();

  // Added.
  assert.equal((await send("POST", "", { name: "Phone screen", type: "screening", position: 1 })).status, 201);
  assert.equal((await send("POST", "", { name: "Reference check", type: "other" })).status, 201);
  assert.equal((await send("POST", "", { name: "phone SCREEN", type: "other" })).status, 400, "not a name in use");
  let rows = await rulesHold();
  const id = (name: string) => rows.find((r) => r.name === name)!.id;

  // Renamed, the fixed stages too.
  assert.equal((await send("PATCH", `/${id("Shortlisted")}`, { name: "Longlist" })).status, 200);
  assert.equal((await send("PATCH", `/${id("Hired")}`, { name: "Offer accepted" })).status, 200);
  assert.equal((await send("PATCH", `/${id("Offer")}`, { name: "phone screen" })).status, 400, "not a name in use");
  rows = await rulesHold();

  // Reordered: the reference check straight after applying.
  const reference = id("Reference check");
  const order = [rows[0]!.id, reference, ...rows.slice(1).map((r) => r.id).filter((s) => s !== reference)];
  assert.equal((await send("PUT", "/order", { stageIds: order })).status, 200);
  const moved = [...order.slice(0, -3), order.at(-1)!, ...order.slice(-3, -1)];
  assert.equal((await send("PUT", "/order", { stageIds: moved })).status, 400, "the fixed stages stay where they are");
  rows = await rulesHold();

  // Deleted.
  assert.equal((await send("DELETE", `/${id("Assessment")}`)).status, 204);
  assert.equal((await send("DELETE", `/${id("Offer accepted")}`)).status, 409, "not a fixed stage");
  rows = await rulesHold();

  assert.deepEqual(
    rows.map((r) => [r.name, r.type]),
    [
      ["Applied", "applied"],
      ["Reference check", "other"],
      ["Phone screen", "screening"],
      ["AI screened", "screening"],
      ["Longlist", "shortlisted"],
      ["Interview", "interview"],
      ["Offer", "offer"],
      ["Offer accepted", "hired"],
      ["Rejected", "rejected"],
      ["Withdrawn", "withdrawn"],
    ],
  );
});
