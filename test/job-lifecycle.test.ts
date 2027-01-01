import assert from "node:assert/strict";
import { after, test } from "node:test";
import type { JobStatus } from "../src/generated/prisma/client.js";
import { db } from "../src/lib/db.js";
import { adminJobBody, reviewQueueBody } from "../src/schemas/admin-jobs.schema.js";
import { dateInLagos, jobBody } from "../src/schemas/jobs.schema.js";
import { call, signedInUser, startApi, testEmails, type Reply } from "./api.js";
import { deleteTestRoles, staffUser } from "./staff.js";
import { ownerWithCompany, signedInMember } from "./team.js";

// A job's life after the draft: publishing, review, pausing, closing and expiry.

const api = startApi();
const emails = testEmails("lifecycle");
const accountIds: string[] = [];

after(async () => {
  await api.close();
  await db.hiringAccount.deleteMany({ where: { id: { in: accountIds } } });
  await db.user.deleteMany({ where: { email: { in: emails.all } } });
  await deleteTestRoles();
  await db.$disconnect();
});

/** Everything a job needs to be published, beyond its title. */
const COMPLETE = {
  description:
    "We're looking for a backend developer to build and run the APIs behind our payments app, working with a small team in Ikeja.",
  categoryId: "software-development",
  employmentType: "full_time",
  workArrangement: "on_site",
  locationIds: ["NG-LA"],
} as const;

const fieldsOf = (res: Reply) => (res.body?.error?.details ?? []).map((d: { field: string }) => d.field);
const inDays = (days: number) => dateInLagos(new Date(Date.now() + days * 86_400_000));

async function verify(accountId: string) {
  await db.hiringAccount.update({ where: { id: accountId }, data: { verification: "domain", verifiedAt: new Date() } });
}

async function draft(accountId: string, token: string, fields: object = COMPLETE) {
  const res = await call(api.base, `/v1/accounts/${accountId}/jobs`, { token, body: { title: "Backend developer", ...fields } });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return `/v1/accounts/${accountId}/jobs/${res.body.id}`;
}

const publish = (jobPath: string, token: string) => call(api.base, `${jobPath}/publish`, { method: "POST", token });

test("a complete job from a verified company goes live at once; an incomplete one lists what it needs", async () => {
  const { accountId } = await ownerWithCompany(api.base, emails, accountIds);
  await verify(accountId);
  const lead = await signedInMember(api.base, emails, accountId, "lead_hiring_manager");
  const otherLead = await signedInMember(api.base, emails, accountId, "lead_hiring_manager");
  const member = await signedInMember(api.base, emails, accountId, "team_member");
  const token = lead.accessToken;
  const jobPath = await draft(accountId, token, {});

  let res = await publish(jobPath, token);
  assert.equal(res.status, 409);
  assert.equal(res.body.error.code, "JOB_INCOMPLETE");
  assert.deepEqual(fieldsOf(res), ["description", "categoryId", "employmentType", "workArrangement", "locationIds"], "everything missing at once");

  const patch = (body: object) => call(api.base, jobPath, { method: "PATCH", token, body });
  assert.equal((await patch({ ...COMPLETE, description: "Too short to tell anyone what the job is.", applyMode: "external" })).status, 200);
  res = await publish(jobPath, token);
  assert.deepEqual(fieldsOf(res), ["description", "externalUrl"]);
  assert.equal((await patch({ description: COMPLETE.description, workArrangement: "remote", locationIds: [], applyMode: "on_platform" })).status, 200);

  assert.equal((await publish(jobPath, member.accessToken)).status, 403, "team members don't publish");
  assert.equal((await publish(jobPath, otherLead.accessToken)).status, 404, "nor other leads");

  const before = Date.now();
  res = await publish(jobPath, token);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const job = jobBody.parse(res.body);
  assert.equal(job.status, "published", "a remote job needs no location");
  assert.ok(Date.parse(job.publishedAt!) >= before - 5000);
  assert.equal(job.deadline, inDays(30), "a job without a deadline gets one 30 days ahead");
  assert.ok(!("flaggedPhrases" in res.body), "the scam check's matches are for staff");

  res = await publish(jobPath, token);
  assert.equal(res.status, 409, "only drafts are published");
  assert.equal(res.body.error.code, "CONFLICT");
});

test("staff review first: unverified accounts, individuals, domestic jobs and jobs that ask for money", async () => {
  const unverified = await ownerWithCompany(api.base, emails, accountIds);
  const company = await ownerWithCompany(api.base, emails, accountIds);
  await verify(company.accountId);
  const person = await signedInUser(api.base, emails);
  const individual = await call(api.base, "/v1/accounts", { token: person.accessToken, body: { kind: "individual", name: "Bola Ade" } });
  assert.equal(individual.status, 201);
  accountIds.push(individual.body.id);
  await verify(individual.body.id);

  const token = company.owner.accessToken;
  const cases: [string, string, string][] = [
    [await draft(unverified.accountId, unverified.owner.accessToken, { ...COMPLETE, deadline: inDays(10) }), unverified.owner.accessToken, "an unverified account"],
    [await draft(individual.body.id, person.accessToken, { ...COMPLETE, workArrangement: "remote", locationIds: [] }), person.accessToken, "an individual"],
    [await draft(company.accountId, token, { ...COMPLETE, categoryId: "domestic-work" }), token, "a domestic job"],
    [
      await draft(company.accountId, token, { ...COMPLETE, description: `${COMPLETE.description} Shortlisted candidates pay a Registration  Fee of N5,000.` }),
      token,
      "a registration fee",
    ],
  ];
  for (const [jobPath, who, why] of cases) {
    const res = await publish(jobPath, who);
    assert.equal(res.status, 200, why);
    assert.equal(res.body.status, "pending_review", why);
    assert.equal(res.body.publishedAt, null, why);
  }
  assert.equal((await db.job.findFirstOrThrow({ where: { id: cases[0]![0].split("/").pop()! } })).deadline?.toISOString().slice(0, 10), inDays(10), "its own deadline kept");
  const flagged = await db.job.findUniqueOrThrow({ where: { id: cases[3]![0].split("/").pop()! } });
  assert.deepEqual(flagged.flaggedPhrases, ["registration fee"], "staff see what matched");
  assert.ok(flagged.submittedAt, "and since when it waits");

  // Screening questions count too.
  const asks = await draft(company.accountId, token);
  const questions = await call(api.base, `${asks}/questions`, {
    method: "PUT",
    token,
    body: { questions: [{ prompt: "Can you pay the form fee on your first day?", type: "yes_no" }] },
  });
  assert.equal(questions.status, 200);
  assert.equal((await publish(asks, token)).body.status, "pending_review");
});

test("an unverified account has at most 5 jobs live or waiting for review, and a passed deadline needs changing", async () => {
  const { owner, accountId } = await ownerWithCompany(api.base, emails, accountIds);
  const token = owner.accessToken;
  const ownerMembership = await db.membership.findFirstOrThrow({ where: { accountId, role: "owner" } });
  await db.job.createMany({
    data: Array.from({ length: 5 }, (_, i) => ({
      accountId,
      leadId: ownerMembership.id,
      title: `Waiting ${i}`,
      status: "pending_review" as const,
      submittedAt: new Date(),
    })),
  });

  const jobPath = await draft(accountId, token);
  const res = await publish(jobPath, token);
  assert.equal(res.status, 409);
  assert.match(res.body.error.message, /5 jobs live or waiting for review/);

  const jobId = jobPath.split("/").pop()!;
  await db.job.update({ where: { id: jobId }, data: { deadline: new Date(`${inDays(-1)}T00:00:00Z`) } });
  const stale = await publish(jobPath, token);
  assert.equal(stale.body.error.code, "JOB_INCOMPLETE", "what's missing comes before the limit");
  assert.deepEqual(fieldsOf(stale), ["deadline"]);
});

test("the database keeps each status's fields", async () => {
  const { accountId } = await ownerWithCompany(api.base, emails, accountIds);
  const leadId = (await db.membership.findFirstOrThrow({ where: { accountId, role: "owner" } })).id;
  const base = { accountId, leadId, title: "Cashier" };
  const deadline = new Date(`${inDays(5)}T00:00:00Z`);
  const now = new Date();
  for (const [data, why] of [
    [{ status: "pending_review" }, "waiting for review since when"],
    [{ submittedAt: now }, "only while waiting"],
    [{ status: "published", deadline }, "live jobs know when they went live"],
    [{ status: "published", publishedAt: now }, "live jobs have a deadline"],
    [{ status: "closed", publishedAt: now, closedAt: now }, "closed jobs say why"],
    [{ status: "expired", publishedAt: now }, "expired jobs say when"],
    [{ closeReason: "filled" }, "only closed jobs have a reason"],
    [{ status: "published", publishedAt: now, deadline, reviewNote: "Fix the pay" }, "staff notes are for drafts"],
  ] as const) {
    await assert.rejects(db.job.create({ data: { ...base, ...data } }), why);
  }
  await db.job.create({ data: { ...base, status: "closed", publishedAt: now, closedAt: now, closeReason: "filled" } });
});

test("staff work through the review queue oldest first, approving or sending back with a note, and each decision is audited", async () => {
  const moderator = await staffUser(api.base, emails, { permissions: ["jobs.moderate"] });
  const otherStaff = await staffUser(api.base, emails, { permissions: ["users.read"] });
  const { owner, accountId } = await ownerWithCompany(api.base, emails, accountIds);
  const token = owner.accessToken;
  const admin = (path: string, options: { method?: string; body?: object; token?: string } = {}) =>
    call(api.base, `/v1/admin/jobs${path}`, { token: moderator.accessToken, ...options });

  const paths = [
    await draft(accountId, token),
    await draft(accountId, token, { ...COMPLETE, description: `${COMPLETE.description} Pay a refundable deposit before you start.` }),
    await draft(accountId, token),
  ];
  const ids = paths.map((path) => path.split("/").pop()!);
  for (const path of paths) assert.equal((await publish(path, token)).body.status, "pending_review", "an unverified account");
  // Oldest first: the second went in first.
  for (const [i, id] of [ids[1], ids[0], ids[2]].entries()) {
    await db.job.update({ where: { id: id! }, data: { submittedAt: new Date(Date.UTC(2001, 0, 1, 0, 0, i)) } });
  }

  const queue = await admin("/review-queue?limit=100");
  assert.equal(queue.status, 200, JSON.stringify(queue.body));
  const { data, total } = reviewQueueBody.parse(queue.body);
  const mine = data.filter((item) => ids.includes(item.id));
  assert.deepEqual(mine.map((item) => item.id), [ids[1], ids[0], ids[2]]);
  assert.ok(total >= 3);
  assert.deepEqual(mine[0]!.reasons, ["unverified", "flagged"]);
  assert.deepEqual(mine[0]!.flaggedPhrases, ["refundable deposit"]);
  assert.deepEqual(mine[1]!.reasons, ["unverified"]);
  assert.equal(mine[1]!.account.verification, "unverified");
  assert.equal(mine[1]!.category?.id, "software-development");
  assert.equal((await admin("/review-queue?limit=1")).body.data.length, 1);
  assert.equal((await admin("/review-queue", { token })).status, 403, "posters don't see the queue");
  assert.equal((await admin("/review-queue", { token: otherStaff.accessToken })).status, 403, "nor staff without jobs.moderate");
  assert.equal((await admin(`/${ids[0]}/approve`, { method: "POST", token: otherStaff.accessToken })).status, 403);

  const seen = await admin(`/${ids[1]}`);
  assert.equal(seen.status, 200, JSON.stringify(seen.body));
  const full = adminJobBody.parse(seen.body);
  assert.equal(full.canEdit, false);
  assert.deepEqual(full.reasons, ["unverified", "flagged"]);
  assert.equal(full.submittedAt, new Date(Date.UTC(2001, 0, 1)).toISOString());

  // Approve: live, with a deadline.
  let res = await admin(`/${ids[0]}/approve`, { method: "POST" });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.status, "published");
  assert.equal(res.body.deadline, inDays(30));
  assert.equal(res.body.submittedAt, null);
  assert.equal((await call(api.base, paths[0]!, { token })).body.status, "published", "the poster sees it live");
  assert.equal((await admin(`/${ids[0]}/approve`, { method: "POST" })).status, 409, "only waiting jobs");

  // Send back: a draft with a note the poster sees, until they publish again.
  assert.equal((await admin(`/${ids[1]}/reject`, { method: "POST", body: { reason: "  " } })).status, 400, "a reason is required");
  res = await admin(`/${ids[1]}/reject`, { method: "POST", body: { reason: "  Take out the deposit: candidates never pay.  " } });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.status, "draft");
  const asPoster = await call(api.base, paths[1]!, { token });
  assert.equal(asPoster.body.reviewNote, "Take out the deposit: candidates never pay.");
  assert.ok(!("flaggedPhrases" in asPoster.body));
  assert.equal((await admin(`/${ids[1]}/approve`, { method: "POST" })).status, 409, "a draft isn't approved");
  assert.equal((await call(api.base, paths[1]!, { method: "PATCH", token, body: { description: COMPLETE.description } })).status, 200);
  res = await publish(paths[1]!, token);
  assert.equal(res.body.status, "pending_review");
  assert.equal(res.body.reviewNote, null, "publishing again clears the note");

  // The poster takes one out of review.
  res = await call(api.base, `${paths[2]}/withdraw`, { method: "POST", token });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.status, "draft");
  assert.equal((await call(api.base, `${paths[2]}/withdraw`, { method: "POST", token })).status, 409);
  assert.equal((await admin(`/${ids[2]}/reject`, { method: "POST", body: { reason: "Too late" } })).status, 409);

  // A passed deadline, or an account that can't post, isn't approved.
  await db.job.update({ where: { id: ids[1]! }, data: { deadline: new Date(`${inDays(-1)}T00:00:00Z`) } });
  res = await admin(`/${ids[1]}/approve`, { method: "POST" });
  assert.equal(res.status, 409);
  assert.match(res.body.error.message, /deadline has passed/);
  await db.job.update({ where: { id: ids[1]! }, data: { deadline: null } });
  await db.hiringAccount.update({ where: { id: accountId }, data: { status: "suspended" } });
  res = await admin(`/${ids[1]}/approve`, { method: "POST" });
  assert.equal(res.status, 409);
  assert.match(res.body.error.message, /suspended/);

  const audits = await db.auditLog.findMany({ where: { targetId: { in: ids } }, orderBy: { id: "asc" } });
  assert.deepEqual(
    audits.map((row) => [row.action, row.targetType, row.targetId, row.actorId, row.reason]),
    [
      ["jobs.approve", "job", ids[0], moderator.userId, null],
      ["jobs.reject", "job", ids[1], moderator.userId, "Take out the deposit: candidates never pay."],
    ],
  );
  assert.equal((await admin("/not-a-job")).status, 400);
});

test("a live job pauses, resumes and closes; a closed job doesn't change", async () => {
  const { owner, accountId } = await ownerWithCompany(api.base, emails, accountIds);
  await verify(accountId);
  const token = owner.accessToken;
  const jobPath = await draft(accountId, token);
  const act = (action: string, body?: object) => call(api.base, `${jobPath}/${action}`, { method: "POST", token, ...(body && { body }) });
  const patch = (body: object) => call(api.base, jobPath, { method: "PATCH", token, body });

  assert.equal((await act("pause")).status, 409, "drafts don't pause");
  const closeDraft = await act("close", { reason: "cancelled" });
  assert.equal(closeDraft.status, 409);
  assert.match(closeDraft.body.error.message, /delete it instead/);
  assert.equal((await publish(jobPath, token)).body.status, "published");

  let res = await act("pause");
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.status, "paused");
  assert.equal((await act("pause")).status, 409);
  assert.equal((await act("resume")).body.status, "published");
  assert.equal((await act("resume")).status, 409, "only paused jobs resume");

  // A live job stays complete and keeps a deadline.
  res = await patch({ description: "Now too short." });
  assert.equal(res.status, 409);
  assert.equal(res.body.error.code, "JOB_INCOMPLETE");
  assert.deepEqual(fieldsOf(res), ["description"]);
  assert.equal((await call(api.base, jobPath, { token })).body.description, COMPLETE.description, "the edit is undone");
  res = await patch({ deadline: null });
  assert.equal(res.status, 400);
  assert.deepEqual(fieldsOf(res), ["deadline"]);
  assert.equal((await patch({ title: "Senior backend developer" })).body.status, "published", "other edits are fine");

  // A paused job resumes only if it's still complete. Edits keep it so; the real case is a
  // passed deadline, but the worker, running in other test files meanwhile, would expire that.
  assert.equal((await act("pause")).body.status, "paused");
  const jobId = jobPath.split("/").pop()!;
  await db.job.update({ where: { id: jobId }, data: { description: "Too short now." } });
  res = await act("resume");
  assert.equal(res.body.error.code, "JOB_INCOMPLETE");
  assert.deepEqual(fieldsOf(res), ["description"]);
  assert.equal((await patch({ description: COMPLETE.description, deadline: inDays(14) })).status, 200);
  assert.equal((await act("resume")).body.status, "published");

  assert.equal((await act("close", { reason: "hired" })).status, 400);
  res = await act("close", { reason: "filled" });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const closed = jobBody.parse(res.body);
  assert.equal(closed.status, "closed");
  assert.equal(closed.closeReason, "filled");
  assert.ok(closed.closedAt);

  // Finished: nothing about it changes, though who's on its team still can.
  for (const action of ["close", "pause", "resume", "publish"]) assert.equal((await act(action, { reason: "filled" })).status, 409, action);
  res = await patch({ title: "Backend developer again" });
  assert.equal(res.status, 409);
  assert.match(res.body.error.message, /Duplicate it/);
  assert.equal((await call(api.base, `${jobPath}/questions`, { method: "PUT", token, body: { questions: [] } })).status, 409);
  assert.equal((await call(api.base, `${jobPath}/stages`, { token, body: { name: "Reference check", type: "other" } })).status, 409);
  assert.equal((await call(api.base, `${jobPath}/team`, { method: "PUT", token, body: { memberIds: [] } })).status, 200);
  assert.equal((await call(api.base, jobPath, { method: "DELETE", token })).status, 409);
});

test("an edit that asks for money, or moves a live job into domestic work, sends it back to review", async () => {
  const moderator = await staffUser(api.base, emails, { permissions: ["jobs.moderate"] });
  const { owner, accountId } = await ownerWithCompany(api.base, emails, accountIds);
  await verify(accountId);
  const token = owner.accessToken;
  const jobPath = await draft(accountId, token);
  const jobId = jobPath.split("/").pop()!;
  const patch = (body: object, path = jobPath) => call(api.base, path, { method: "PATCH", token, body });
  const flagged = async () => (await db.job.findUniqueOrThrow({ where: { id: jobId } })).flaggedPhrases;
  assert.equal((await publish(jobPath, token)).body.status, "published");

  const withFee = `${COMPLETE.description} Successful candidates pay a training fee.`;
  let res = await patch({ description: withFee });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.status, "pending_review", "a new match goes to staff");
  assert.deepEqual(await flagged(), ["training fee"]);
  assert.ok(res.body.publishedAt, "it went live before");

  // Edits while it waits keep the matches current.
  res = await patch({ benefits: ["Medical fee paid by us"] });
  assert.equal(res.body.status, "pending_review");
  assert.deepEqual(await flagged(), ["training fee", "medical fee"]);
  assert.equal((await patch({ benefits: [] })).status, 200);
  assert.deepEqual(await flagged(), ["training fee"]);

  // Staff approve it as it is; edits that match nothing new leave it live.
  res = await call(api.base, `/v1/admin/jobs/${jobId}/approve`, { method: "POST", token: moderator.accessToken });
  assert.equal(res.body.status, "published");
  assert.equal((await patch({ title: "Backend engineer" })).body.status, "published", "what staff approved stays approved");

  // Questions count, paused jobs too.
  assert.equal((await call(api.base, `${jobPath}/pause`, { method: "POST", token })).body.status, "paused");
  res = await call(api.base, `${jobPath}/questions`, {
    method: "PUT",
    token,
    body: { questions: [{ prompt: "Will you pay a deposit for your uniform?", type: "yes_no" }] },
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal((await call(api.base, jobPath, { token })).body.status, "pending_review");

  // Moving into domestic work.
  const other = await draft(accountId, token);
  assert.equal((await publish(other, token)).body.status, "published");
  res = await patch({ categoryId: "domestic-work" }, other);
  assert.equal(res.body.status, "pending_review");
});

test("a duplicate copies a job in any status into a new draft, with its stages, questions and team", async () => {
  const { accountId } = await ownerWithCompany(api.base, emails, accountIds);
  await verify(accountId);
  const lead = await signedInMember(api.base, emails, accountId, "lead_hiring_manager");
  const member = await signedInMember(api.base, emails, accountId, "team_member");
  const token = lead.accessToken;
  const jobPath = await draft(accountId, token, { ...COMPLETE, deadline: inDays(10), benefits: ["Health insurance"], payMin: 400000, payMax: 600000 });
  const get = (path: string) => call(api.base, path, { token });
  assert.equal((await call(api.base, `${jobPath}/stages`, { token, body: { name: "Reference check", type: "other" } })).status, 201);
  const questions = [{ prompt: "Have you built a payments API?", type: "yes_no", required: true, acceptedAnswers: ["yes"] }];
  assert.equal((await call(api.base, `${jobPath}/questions`, { method: "PUT", token, body: { questions } })).status, 200);
  assert.equal((await call(api.base, `${jobPath}/team`, { method: "PUT", token, body: { memberIds: [member.membershipId] } })).status, 200);
  assert.equal((await publish(jobPath, token)).body.status, "published");
  assert.equal((await call(api.base, `${jobPath}/close`, { method: "POST", token, body: { reason: "cancelled" } })).status, 200);

  assert.equal((await call(api.base, `${jobPath}/duplicate`, { method: "POST", token: member.accessToken })).status, 403, "team members don't");
  const res = await call(api.base, `${jobPath}/duplicate`, { method: "POST", token });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  const copy = jobBody.parse(res.body);
  const original = jobBody.parse((await get(jobPath)).body);
  assert.notEqual(copy.id, original.id);
  assert.equal(copy.status, "draft");
  assert.equal(copy.deadline, null, "a new deadline is chosen, or given when it goes live");
  for (const gone of ["publishedAt", "closedAt", "closeReason", "reviewNote"] as const) assert.equal(copy[gone], null, gone);
  const same = (job: typeof copy) => ({ ...job, id: null, status: null, deadline: null, publishedAt: null, closedAt: null, closeReason: null, createdAt: null, updatedAt: null });
  assert.deepEqual(same(copy), same(original), "every field, the lead and the locations");

  const copyPath = `/v1/accounts/${accountId}/jobs/${copy.id}`;
  const names = async (path: string) => (await get(`${path}/stages`)).body.data.map((s: { name: string; type: string }) => `${s.name}:${s.type}`);
  assert.deepEqual(await names(copyPath), await names(jobPath));
  const prompts = async (path: string) =>
    (await get(`${path}/questions`)).body.data.map(({ prompt, type, required, acceptedAnswers }: Record<string, unknown>) => ({ prompt, type, required, acceptedAnswers }));
  assert.deepEqual(await prompts(copyPath), await prompts(jobPath));
  assert.deepEqual((await get(`${copyPath}/team`)).body.data, (await get(`${jobPath}/team`)).body.data);
  assert.equal((await call(api.base, copyPath, { token: member.accessToken })).status, 200, "the team sees the copy");

  const live = await publish(copyPath, token);
  assert.equal(live.body.status, "published");
  assert.equal(live.body.deadline, inDays(30));
});

test("done when: each status change is tested, with every change a status refuses", async () => {
  // Expiry by the worker is in test/worker.test.ts, which runs the real worker.
  const moderator = await staffUser(api.base, emails, { permissions: ["jobs.moderate"] });
  const { owner, accountId } = await ownerWithCompany(api.base, emails, accountIds);
  await verify(accountId);
  const token = owner.accessToken;
  const leadId = (await db.membership.findFirstOrThrow({ where: { accountId, role: "owner" } })).id;
  const now = new Date();
  const live = { publishedAt: now, deadline: new Date(`${inDays(20)}T00:00:00Z`) };
  const STATUSES: Record<JobStatus, object> = {
    draft: {},
    pending_review: { submittedAt: now },
    published: live,
    paused: live,
    closed: { ...live, closedAt: now, closeReason: "cancelled" },
    expired: { ...live, closedAt: now },
  };
  const { locationIds, ...fields } = COMPLETE;
  const jobIn = async (status: JobStatus) =>
    (
      await db.job.create({
        data: { accountId, leadId, title: `A ${status} job`, ...fields, locations: { create: locationIds.map((locationId) => ({ locationId })) }, status, ...STATUSES[status] },
        select: { id: true },
      })
    ).id;
  const path = (jobId: string) => `/v1/accounts/${accountId}/jobs/${jobId}`;
  const post = (url: string, body?: object, as = token) => call(api.base, url, { method: "POST", token: as, ...(body && { body }) });

  const actions: Record<string, (jobId: string) => Promise<Reply>> = {
    publish: (id) => post(`${path(id)}/publish`),
    withdraw: (id) => post(`${path(id)}/withdraw`),
    approve: (id) => post(`/v1/admin/jobs/${id}/approve`, undefined, moderator.accessToken),
    "send back": (id) => post(`/v1/admin/jobs/${id}/reject`, { reason: "Say what the pay is." }, moderator.accessToken),
    pause: (id) => post(`${path(id)}/pause`),
    resume: (id) => post(`${path(id)}/resume`),
    close: (id) => post(`${path(id)}/close`, { reason: "filled" }),
    edit: (id) => call(api.base, path(id), { method: "PATCH", token, body: { openings: 2 } }),
  };
  // Where each action takes a job in each status. Any status left out answers 409 and stays put.
  const MOVES: Record<string, Partial<Record<JobStatus, JobStatus>>> = {
    publish: { draft: "published" },
    withdraw: { pending_review: "draft" },
    approve: { pending_review: "published" },
    "send back": { pending_review: "draft" },
    pause: { published: "paused" },
    resume: { paused: "published" },
    close: { published: "closed", paused: "closed" },
    edit: { draft: "draft", pending_review: "pending_review", published: "published", paused: "paused" },
  };

  // A job an action refused is still in its status, so the next action can use it.
  const unused = new Map<JobStatus, string>();
  for (const [action, act] of Object.entries(actions)) {
    for (const status of Object.keys(STATUSES) as JobStatus[]) {
      const jobId = unused.get(status) ?? (await jobIn(status));
      unused.delete(status);
      const res = await act(jobId);
      const to = MOVES[action]![status];
      const saved = (await db.job.findUniqueOrThrow({ where: { id: jobId } })).status;
      if (to) {
        assert.equal(res.status, 200, `${action} from ${status}: ${JSON.stringify(res.body)}`);
        assert.equal(res.body.status, to, `${action} from ${status}`);
        assert.equal(saved, to, `${action} from ${status}, saved`);
      } else {
        assert.equal(res.status, 409, `${action} from ${status}: ${JSON.stringify(res.body)}`);
        assert.equal(saved, status, `${action} leaves a job that is ${status} as it was`);
        unused.set(status, jobId);
      }
    }
  }

  // Any job can be duplicated into a new draft, and the original stays as it was.
  for (const status of Object.keys(STATUSES) as JobStatus[]) {
    const jobId = unused.get(status) ?? (await jobIn(status));
    const res = await post(`${path(jobId)}/duplicate`);
    assert.equal(res.status, 201, `duplicate from ${status}: ${JSON.stringify(res.body)}`);
    assert.equal(res.body.status, "draft");
    assert.equal((await db.job.findUniqueOrThrow({ where: { id: jobId } })).status, status);
  }
});
