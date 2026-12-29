import assert from "node:assert/strict";
import { after, test } from "node:test";
import { db } from "../src/lib/db.js";
import { DEFAULT_STAGES } from "../src/lib/pipeline.js";
import { pipelineTemplateResultBody } from "../src/schemas/pipeline-template.schema.js";
import { call, startApi, testEmails } from "./api.js";
import { ownerWithCompany, signedInMember } from "./team.js";

// The pipeline template: the defaults, who changes it, and the rules for stages.

const api = startApi();
const emails = testEmails("pipeline");
const accountIds: string[] = [];

after(async () => {
  await api.close();
  await db.hiringAccount.deleteMany({ where: { id: { in: accountIds } } });
  await db.user.deleteMany({ where: { email: { in: emails.all } } });
  await db.$disconnect();
});

const stage = (name: string, type: string) => ({ name, type });
const ending = [stage("Hired", "hired"), stage("Rejected", "rejected"), stage("Withdrawn", "withdrawn")];

test("accounts start with the default stages; the owner and admins change them, within the rules", async () => {
  const { owner, accountId } = await ownerWithCompany(api.base, emails, accountIds);
  const admin = await signedInMember(api.base, emails, accountId, "admin");
  const lead = await signedInMember(api.base, emails, accountId, "lead_hiring_manager");
  const member = await signedInMember(api.base, emails, accountId, "team_member");
  const path = `/v1/accounts/${accountId}/pipeline-template`;

  const start = await call(api.base, path, { token: member.accessToken });
  assert.equal(start.status, 200);
  pipelineTemplateResultBody.parse(start.body);
  assert.deepEqual(start.body, { stages: DEFAULT_STAGES, isDefault: true });

  const custom = [
    stage("Applied", "applied"),
    stage(" Phone screen ", "screening"),
    stage("Technical test", "assessment"),
    stage("Interview 1", "interview"),
    stage("Interview 2", "interview"),
    stage("Offer", "offer"),
    stage("Rejected", "rejected"),
    stage("Hired", "hired"),
    stage("Withdrawn", "withdrawn"),
  ];
  assert.equal((await call(api.base, path, { method: "PUT", token: lead.accessToken, body: { stages: custom } })).status, 403);

  const broken: [string, unknown[], string][] = [
    ["applied isn't first", [stage("Screen", "screening"), stage("Applied", "applied"), ...ending], "stages.0.type"],
    ["two applied stages", [stage("Applied", "applied"), stage("Applied again", "applied"), ...ending], "stages.1.type"],
    ["a final stage in the middle", [stage("Applied", "applied"), stage("Hired early", "hired"), stage("Offer", "offer"), ...ending], "stages.1.type"],
    ["hired twice, no withdrawn", [stage("Applied", "applied"), stage("Hired", "hired"), stage("Rejected", "rejected"), stage("Hired too", "hired")], "stages"],
    ["the same name in another case", [stage("Applied", "applied"), stage("interview", "interview"), stage("Interview", "interview"), ...ending], "stages.2.name"],
    ["too few", [stage("Applied", "applied"), stage("Hired", "hired"), stage("Rejected", "rejected")], "stages"],
    [
      "too many",
      [stage("Applied", "applied"), ...Array.from({ length: 17 }, (_, i) => stage(`Round ${i}`, "interview")), ...ending],
      "stages",
    ],
    ["an unknown type", [stage("Applied", "applied"), stage("Coffee", "coffee"), ...ending], "stages.1.type"],
  ];
  for (const [what, stages, field] of broken) {
    const res = await call(api.base, path, { method: "PUT", token: admin.accessToken, body: { stages } });
    assert.equal(res.status, 400, what);
    assert.ok(
      res.body.error.details.some((d: { field: string }) => d.field === field),
      `${what}: ${JSON.stringify(res.body.error.details)}`,
    );
  }

  const set = await call(api.base, path, { method: "PUT", token: admin.accessToken, body: { stages: custom } });
  assert.equal(set.status, 200, JSON.stringify(set.body));
  assert.equal(set.body.isDefault, false);
  assert.equal(set.body.stages[1].name, "Phone screen");
  assert.deepEqual((await call(api.base, path, { token: member.accessToken })).body, set.body);

  // Twenty is the most; the defaults, sent back, are the defaults again.
  const twenty = [stage("Applied", "applied"), ...Array.from({ length: 16 }, (_, i) => stage(`Round ${i}`, "interview")), ...ending];
  assert.equal((await call(api.base, path, { method: "PUT", token: owner.accessToken, body: { stages: twenty } })).body.stages.length, 20);
  assert.equal((await call(api.base, path, { method: "PUT", token: owner.accessToken, body: { stages: DEFAULT_STAGES } })).body.isDefault, true);

  await call(api.base, path, { method: "PUT", token: owner.accessToken, body: { stages: custom } });
  assert.equal((await call(api.base, path, { method: "DELETE", token: lead.accessToken })).status, 403);
  const reset = await call(api.base, path, { method: "DELETE", token: admin.accessToken });
  assert.equal(reset.status, 200);
  assert.deepEqual(reset.body, { stages: DEFAULT_STAGES, isDefault: true });
  assert.equal((await db.hiringAccount.findUniqueOrThrow({ where: { id: accountId } })).pipelineTemplate, null);
});
