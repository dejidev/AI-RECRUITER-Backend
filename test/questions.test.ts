import assert from "node:assert/strict";
import { after, test } from "node:test";
import { db } from "../src/lib/db.js";
import { questionListBody } from "../src/schemas/questions.schema.js";
import { call, startApi, testEmails, type Reply } from "./api.js";
import { ownerWithCompany, signedInMember } from "./team.js";

// Screening questions: setting them, keeping a question by its id, and the rules.

const api = startApi();
const emails = testEmails("questions");
const accountIds: string[] = [];

after(async () => {
  await api.close();
  await db.hiringAccount.deleteMany({ where: { id: { in: accountIds } } });
  await db.user.deleteMany({ where: { email: { in: emails.all } } });
  await db.$disconnect();
});

const A_V7_ID = "0193f8c4-7a1e-7c3b-9d2e-4f5a6b7c8d9e";
const fieldOf = (res: Reply) => res.body?.error?.details?.[0]?.field as string | undefined;
const listOf = (res: Reply) => questionListBody.parse(res.body).data;

async function newJob(accountId: string, token: string) {
  const res = await call(api.base, `/v1/accounts/${accountId}/jobs`, { token, body: { title: "Accountant" } });
  assert.equal(res.status, 201);
  return `/v1/accounts/${accountId}/jobs/${res.body.id}/questions`;
}

const put = (path: string, token: string, questions: object[]) => call(api.base, path, { method: "PUT", token, body: { questions } });

test("a job's lead sets its screening questions, and questions sent with an id keep it", async () => {
  const { accountId } = await ownerWithCompany(api.base, emails, accountIds);
  const lead = await signedInMember(api.base, emails, accountId, "lead_hiring_manager");
  const admin = await signedInMember(api.base, emails, accountId, "admin");
  const otherLead = await signedInMember(api.base, emails, accountId, "lead_hiring_manager");
  const member = await signedInMember(api.base, emails, accountId, "team_member");
  const path = await newJob(accountId, lead.accessToken);

  let res = await call(api.base, path, { token: lead.accessToken });
  assert.equal(res.status, 200);
  assert.deepEqual(listOf(res), [], "none to start with");

  res = await put(path, lead.accessToken, [
    { prompt: " Do you have an ICAN certificate? ", type: "yes_no", acceptedAnswers: ["yes"] },
    { prompt: "Which state are you in?", type: "single_choice", options: ["Lagos", "Ogun", "Oyo"], acceptedAnswers: ["Lagos", "Ogun"] },
    { prompt: "Which tools do you use?", type: "multiple_choice", options: ["Excel", "Sage", "QuickBooks"], required: false },
    { prompt: "Anything else?", type: "short_text", required: false },
  ]);
  assert.equal(res.status, 200);
  const first = listOf(res);
  assert.deepEqual(
    first.map(({ id: _, ...q }) => q),
    [
      { prompt: "Do you have an ICAN certificate?", type: "yes_no", required: true, options: [], acceptedAnswers: ["yes"] },
      { prompt: "Which state are you in?", type: "single_choice", required: true, options: ["Lagos", "Ogun", "Oyo"], acceptedAnswers: ["Lagos", "Ogun"] },
      { prompt: "Which tools do you use?", type: "multiple_choice", required: false, options: ["Excel", "Sage", "QuickBooks"], acceptedAnswers: [] },
      { prompt: "Anything else?", type: "short_text", required: false, options: [], acceptedAnswers: [] },
    ],
  );
  const [ican, state, tools] = first as [(typeof first)[0], (typeof first)[0], (typeof first)[0]];

  // Reorder, swap two kept questions' prompts, drop two and add one.
  res = await put(path, admin.accessToken, [
    { id: state.id, prompt: ican.prompt, type: "single_choice", options: ["Lagos", "Abuja"] },
    { prompt: "Expected salary?", type: "short_text" },
    { id: ican.id, prompt: state.prompt, type: "yes_no", acceptedAnswers: [] },
  ]);
  assert.equal(res.status, 200);
  const second = listOf(res);
  assert.deepEqual(second.map((q) => q.prompt), [ican.prompt, "Expected salary?", state.prompt]);
  assert.equal(second[0]!.id, state.id, "a question sent with an id keeps it");
  assert.equal(second[2]!.id, ican.id);
  assert.deepEqual(second[0]!.acceptedAnswers, [], "only what's sent is kept: no dealbreaker now");
  assert.ok(![state.id, ican.id, tools.id].includes(second[1]!.id), "a new question gets a new id");
  assert.equal(await db.screeningQuestion.count({ where: { id: tools.id } }), 0, "questions left out are deleted");

  res = await call(api.base, path, { token: admin.accessToken });
  assert.deepEqual(listOf(res), second, "saved");
  for (const who of [otherLead, member]) {
    assert.equal((await call(api.base, path, { token: who.accessToken })).status, 404, "a job they can't see");
  }

  res = await put(path, lead.accessToken, []);
  assert.equal(res.status, 200);
  assert.deepEqual(listOf(res), [], "[] removes them all");
});

test("screening questions keep the rules", async () => {
  const { owner, accountId } = await ownerWithCompany(api.base, emails, accountIds);
  const otherLead = await signedInMember(api.base, emails, accountId, "lead_hiring_manager");
  const member = await signedInMember(api.base, emails, accountId, "team_member");
  const token = owner.accessToken;
  const path = await newJob(accountId, token);
  const otherPath = await newJob(accountId, token);
  const yesNo = { prompt: "Can you start in May?", type: "yes_no" };
  const choice = { prompt: "Which state?", type: "single_choice", options: ["Lagos", "Ogun", "Oyo"] };
  const otherQuestion = listOf(await put(otherPath, token, [yesNo]))[0]!;
  const kept = listOf(await put(path, token, [yesNo]))[0]!;

  const cases: [object[], string][] = [
    [Array.from({ length: 11 }, (_, i) => ({ ...yesNo, prompt: `Question ${i}` })), "questions"],
    [[{ ...yesNo, prompt: "x".repeat(301) }], "questions.0.prompt"],
    [[yesNo, { ...yesNo, prompt: "CAN YOU START IN MAY?" }], "questions.1.prompt"],
    [[{ ...yesNo, options: ["Yes", "No"] }], "questions.0.options"],
    [[{ ...choice, options: ["Lagos"] }], "questions.0.options"],
    [[{ ...choice, options: ["Lagos", "LAGOS"] }], "questions.0.options.1"],
    [[{ ...yesNo, required: false, acceptedAnswers: ["yes"] }], "questions.0.required"],
    [[{ ...yesNo, acceptedAnswers: ["yes", "no"] }], "questions.0.acceptedAnswers"],
    [[{ ...yesNo, acceptedAnswers: ["maybe"] }], "questions.0.acceptedAnswers.0"],
    [[{ ...choice, acceptedAnswers: ["Abuja"] }], "questions.0.acceptedAnswers.0"],
    [[{ ...choice, acceptedAnswers: ["Lagos", "Ogun", "Oyo"] }], "questions.0.acceptedAnswers"],
    [[{ prompt: "Why us?", type: "short_text", acceptedAnswers: ["Money"] }], "questions.0.acceptedAnswers"],
    [[{ ...yesNo, id: A_V7_ID }], "questions.0.id"],
    [[{ ...yesNo, id: otherQuestion.id }], "questions.0.id"],
    [[{ ...yesNo, id: kept.id }, { ...choice, id: kept.id }], "questions.1.id"],
    [[{ ...choice, id: kept.id }], "questions.0.type"],
  ];
  for (const [questions, field] of cases) {
    const res = await put(path, token, questions);
    assert.equal(res.status, 400, field);
    assert.equal(fieldOf(res), field, JSON.stringify(questions).slice(0, 120));
  }
  assert.equal((await put(path, member.accessToken, [])).status, 403, "team members don't set questions");
  assert.equal((await put(path, otherLead.accessToken, [])).status, 404, "nor do other leads");
  assert.deepEqual(listOf(await call(api.base, path, { token })), [kept], "nothing changed");

  // The database keeps the same rules.
  const jobId = (await db.screeningQuestion.findUniqueOrThrow({ where: { id: kept.id } })).jobId;
  const row = { jobId, position: 1, prompt: "Which state?", type: "single_choice" as const, options: ["Lagos", "Ogun"] };
  await assert.rejects(db.screeningQuestion.update({ where: { id: kept.id }, data: { type: "short_text" } }), /type and job never change/);
  await assert.rejects(db.screeningQuestion.create({ data: { ...row, options: ["Lagos"] } }), "choices need two options");
  await assert.rejects(db.screeningQuestion.create({ data: { ...row, acceptedAnswers: ["Abuja"] } }), "accepted answers are options");
  await assert.rejects(db.screeningQuestion.create({ data: { ...row, acceptedAnswers: ["Lagos", "Ogun"] } }), "not every option");
  await assert.rejects(db.screeningQuestion.create({ data: { ...row, required: false, acceptedAnswers: ["Lagos"] } }), "dealbreakers are required");
  await assert.rejects(db.screeningQuestion.create({ data: { ...row, position: 10 } }), "at most 10");
  await assert.rejects(db.screeningQuestion.create({ data: { ...row, position: 0 } }), "positions unique");
  await assert.rejects(db.screeningQuestion.create({ data: { ...row, prompt: "can you start in may?" } }), "prompts unique in any case");
  await assert.rejects(db.screeningQuestion.create({ data: { ...row, type: "yes_no", options: [], acceptedAnswers: ["maybe"] } }), "yes or no");
  await db.screeningQuestion.create({ data: row });
  assert.equal(await db.screeningQuestion.count({ where: { jobId } }), 2, "a valid row goes in");
});
