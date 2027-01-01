import assert from "node:assert/strict";
import { after, test } from "node:test";
import { db } from "../src/lib/db.js";
import { dateInLagos, jobBody, jobListBody } from "../src/schemas/jobs.schema.js";
import { call, startApi, testEmails, type Reply } from "./api.js";
import { ownerWithCompany, signedInMember } from "./team.js";

// Job drafts: who creates them, every field, and the rules the API and the database keep.

const api = startApi();
const emails = testEmails("jobs");
const accountIds: string[] = [];

after(async () => {
  await api.close();
  await db.hiringAccount.deleteMany({ where: { id: { in: accountIds } } });
  await db.user.deleteMany({ where: { email: { in: emails.all } } });
  await db.$disconnect();
});

const jobsPath = (accountId: string) => `/v1/accounts/${accountId}/jobs`;
const inDays = (days: number) => dateInLagos(new Date(Date.now() + days * 86_400_000));
const fieldOf = (res: Reply) => res.body?.error?.details?.[0]?.field as string | undefined;
const A_V7_ID = "0193f8c4-7a1e-7c3b-9d2e-4f5a6b7c8d9e";

async function agencyWithClient(owner: { accessToken: string }) {
  const agency = await call(api.base, "/v1/accounts", { token: owner.accessToken, body: { kind: "agency", name: "Jobs Test Agency" } });
  assert.equal(agency.status, 201);
  accountIds.push(agency.body.id);
  const client = await call(api.base, `/v1/accounts/${agency.body.id}/clients`, {
    token: owner.accessToken,
    body: { name: "Lagos Fintech Ltd", confidential: true },
  });
  assert.equal(client.status, 201);
  return { accountId: agency.body.id as string, clientId: client.body.id as string };
}

test("leads and above create drafts with only a title; a lead's drafts are their own", async () => {
  const { owner, accountId } = await ownerWithCompany(api.base, emails, accountIds);
  const lead = await signedInMember(api.base, emails, accountId, "lead_hiring_manager");
  const otherLead = await signedInMember(api.base, emails, accountId, "lead_hiring_manager");
  const member = await signedInMember(api.base, emails, accountId, "team_member");

  const res = await call(api.base, jobsPath(accountId), { token: lead.accessToken, body: { title: "  Accountant  " } });
  assert.equal(res.status, 201);
  const job = jobBody.parse(res.body);
  assert.equal(job.status, "draft");
  assert.equal(job.title, "Accountant");
  assert.deepEqual(job.lead, { memberId: lead.membershipId, name: "Member lead_hiring_manager" });
  assert.equal(job.client, null);
  assert.equal(job.category, null);
  assert.deepEqual([job.locations, job.skills, job.mustHaves, job.benefits, job.remoteCountries], [[], [], [], [], []]);
  assert.equal(job.currency, "NGN", "naira unless set");
  assert.equal(job.showPay, true);
  assert.equal(job.openings, 1);
  assert.equal(job.coverLetter, "optional");
  assert.equal(job.profileInsteadOfCv, true);
  assert.equal(job.applyMode, "on_platform");
  assert.equal(job.deadline, null);

  const byOwner = await call(api.base, jobsPath(accountId), { token: owner.accessToken, body: { title: "Office manager" } });
  assert.equal(byOwner.status, 201);
  assert.equal(byOwner.body.lead.memberId, (await db.membership.findFirstOrThrow({ where: { accountId, role: "owner" } })).id);

  const asMember = await call(api.base, jobsPath(accountId), { token: member.accessToken, body: { title: "Driver" } });
  assert.equal(asMember.status, 403, "team members don't create jobs");
  assert.match(asMember.body.error.message, /the owner, an admin or a lead hiring manager/);
  const forAnother = await call(api.base, jobsPath(accountId), {
    token: lead.accessToken,
    body: { title: "Driver", leadId: otherLead.membershipId },
  });
  assert.equal(forAnother.status, 403, "a lead can't make a job for another lead");
  const outsider = await call(api.base, jobsPath(accountId), { token: (await ownerWithCompany(api.base, emails, accountIds)).owner.accessToken, body: { title: "Driver" } });
  assert.equal(outsider.status, 404);
});

test("the owner and admins fill every field and choose the lead; an agency names its client", async () => {
  const { owner } = await ownerWithCompany(api.base, emails, accountIds);
  const { accountId, clientId } = await agencyWithClient(owner);
  const admin = await signedInMember(api.base, emails, accountId, "admin");
  const lead = await signedInMember(api.base, emails, accountId, "lead_hiring_manager");
  const deadline = inDays(30);

  const full = {
    title: "Senior backend engineer",
    leadId: lead.membershipId,
    clientId,
    categoryId: "software-development",
    employmentType: "full_time",
    workArrangement: "hybrid",
    locationIds: ["NG-LA-ikeja", "NG-LA", "NG-FC-wuse"],
    remoteCountries: ["ng", "GH"],
    remoteTimeZones: ["Africa/Lagos"],
    seniority: "senior",
    minYearsExperience: 5,
    description: "We move money across Nigeria.\r\nJoin us.",
    responsibilities: ["Build payment APIs", "Mentor engineers"],
    mustHaves: ["5 years of Node.js", "PostgreSQL in production"],
    niceToHaves: ["Experience with Paystack"],
    skills: ["Node.js", "TypeScript", "PostgreSQL"],
    educationLevel: "bachelors",
    certifications: ["AWS Solutions Architect"],
    languages: ["English"],
    payMin: 1_200_000,
    payMax: 1_800_000,
    currency: "ngn",
    payPeriod: "month",
    showPay: false,
    benefits: ["HMO", "Pension", "Remote work allowance"],
    deadline,
    openings: 2,
    coverLetter: "required",
    profileInsteadOfCv: false,
    visaSponsorship: false,
    relocationSupport: true,
    applyMode: "on_platform",
  };
  const res = await call(api.base, jobsPath(accountId), { token: admin.accessToken, body: full });
  assert.equal(res.status, 201);
  const job = jobBody.parse(res.body);
  assert.deepEqual(job.lead, { memberId: lead.membershipId, name: "Member lead_hiring_manager" });
  assert.deepEqual(job.client, { id: clientId, name: "Lagos Fintech Ltd", confidential: true });
  assert.deepEqual(job.category, { id: "software-development", name: "Software development" });
  assert.deepEqual(job.locations, [
    { id: "NG-FC-wuse", name: "Wuse", state: { id: "NG-FC", name: "Abuja (FCT)" } },
    { id: "NG-LA", name: "Lagos", state: null },
    { id: "NG-LA-ikeja", name: "Ikeja", state: { id: "NG-LA", name: "Lagos" } },
  ]);
  assert.deepEqual(job.remoteCountries, ["NG", "GH"]);
  assert.equal(job.description, "We move money across Nigeria.\nJoin us.");
  assert.equal(job.currency, "NGN");
  assert.equal(job.deadline, deadline);
  for (const key of ["employmentType", "workArrangement", "seniority", "minYearsExperience", "responsibilities", "mustHaves", "niceToHaves", "skills", "educationLevel", "certifications", "languages", "payMin", "payMax", "payPeriod", "showPay", "benefits", "openings", "coverLetter", "profileInsteadOfCv", "visaSponsorship", "relocationSupport", "applyMode"] as const) {
    assert.deepEqual(job[key], full[key], key);
  }

  const external = await call(api.base, jobsPath(accountId), {
    token: admin.accessToken,
    body: { title: "Recruiter", applyMode: "external", externalUrl: "https://careers.example.ng/jobs/42" },
  });
  assert.equal(external.status, 201);
  assert.equal(external.body.externalUrl, "https://careers.example.ng/jobs/42");
  assert.equal(external.body.lead.memberId, admin.membershipId, "an admin leads their own jobs unless they name a lead");
});

test("invalid drafts are refused, naming the field that's wrong", async () => {
  const { owner, accountId } = await ownerWithCompany(api.base, emails, accountIds);
  const member = await signedInMember(api.base, emails, accountId, "team_member");
  const elevenPlaces = ["NG-LA", "NG-OY", "NG-OG", "NG-KN", "NG-RI", "NG-FC", "NG-EN", "NG-KD", "NG-ED", "NG-DE", "NG-AB"];
  const cases: [Record<string, unknown>, string][] = [
    [{ title: undefined }, "title"],
    [{ title: "   " }, "title"],
    [{ leadId: member.membershipId }, "leadId"],
    [{ categoryId: "astrology" }, "categoryId"],
    [{ locationIds: ["NG-LA", "NG-LA-atlantis"] }, "locationIds.1"],
    [{ locationIds: ["NG-LA", "NG-LA"] }, "locationIds.1"],
    [{ locationIds: elevenPlaces }, "locationIds"],
    [{ clientId: A_V7_ID }, "clientId"],
    [{ workArrangement: "on_site", remoteCountries: ["NG"] }, "remoteCountries"],
    [{ remoteTimeZones: ["Africa/Lagos"] }, "remoteTimeZones"],
    [{ workArrangement: "remote", remoteCountries: ["XX"] }, "remoteCountries.0"],
    [{ workArrangement: "remote", remoteTimeZones: ["Mars/Olympus"] }, "remoteTimeZones.0"],
    [{ externalUrl: "https://careers.example.ng/1" }, "externalUrl"],
    [{ applyMode: "external", externalUrl: "http://careers.example.ng/1" }, "externalUrl"],
    [{ payMin: 500_000, payMax: 100_000 }, "payMax"],
    [{ payMin: 1500.5 }, "payMin"],
    [{ currency: "NAIRA" }, "currency"],
    [{ deadline: inDays(-1) }, "deadline"],
    [{ deadline: inDays(400) }, "deadline"],
    [{ skills: ["Excel", "excel"] }, "skills.1"],
    [{ responsibilities: ["Keep the books", " "] }, "responsibilities.1"],
    [{ openings: 0 }, "openings"],
    [{ minYearsExperience: 51 }, "minYearsExperience"],
  ];
  for (const [body, field] of cases) {
    const res = await call(api.base, jobsPath(accountId), { token: owner.accessToken, body: { title: "Bookkeeper", ...body } });
    assert.equal(res.status, 400, `${JSON.stringify(body)} is refused`);
    assert.equal(res.body.error.code, "VALIDATION_FAILED");
    assert.equal(fieldOf(res), field, JSON.stringify(body));
  }
  assert.equal(await db.job.count({ where: { accountId } }), 0, "nothing was saved");
});

test("the database keeps a job's rules: its lead, its client, its lists and its locations", async () => {
  const { owner, accountId } = await ownerWithCompany(api.base, emails, accountIds);
  const agency = await agencyWithClient(owner);
  const lead = await signedInMember(api.base, emails, accountId, "lead_hiring_manager");
  const member = await signedInMember(api.base, emails, accountId, "team_member");
  const outsiderLead = await signedInMember(api.base, emails, agency.accountId, "lead_hiring_manager");
  const base = { accountId, leadId: lead.membershipId, title: "Cashier" };

  await assert.rejects(db.job.create({ data: { ...base, leadId: member.membershipId } }), /lead must be/, "a team member can't lead");
  await assert.rejects(db.job.create({ data: { ...base, leadId: outsiderLead.membershipId } }), /lead must be/, "the lead is in the account");
  await assert.rejects(db.job.create({ data: { ...base, clientId: agency.clientId } }), /client must be/, "the client is the account's own");
  await assert.rejects(db.job.create({ data: { ...base, workArrangement: "on_site", remoteCountries: ["NG"] } }), "remote limits need a remote job");
  await assert.rejects(db.job.create({ data: { ...base, applyMode: "external", externalUrl: "http://example.ng" } }), "https only");
  await assert.rejects(db.job.create({ data: { ...base, externalUrl: "https://example.ng" } }), "a link only for external jobs");
  await assert.rejects(db.job.create({ data: { ...base, skills: ["SQL", "sql"] } }), "skills unique in any case");
  await assert.rejects(db.job.create({ data: { ...base, payMin: 2, payMax: 1 } }), "pay in order");
  await assert.rejects(db.job.create({ data: { ...base, title: " Cashier" } }), "trimmed title");

  const job = await db.job.create({ data: base });
  const states = await db.location.findMany({ where: { parentId: null }, take: 11, select: { id: true } });
  await db.jobLocation.createMany({ data: states.slice(0, 10).map((s) => ({ jobId: job.id, locationId: s.id })) });
  await assert.rejects(db.jobLocation.create({ data: { jobId: job.id, locationId: states[10]!.id } }), /at most 10/);

  await assert.rejects(
    db.membership.update({ where: { id: lead.membershipId }, data: { role: "team_member" } }),
    /can't lead jobs/,
    "a lead with jobs can't become a team member",
  );
  await assert.rejects(db.membership.delete({ where: { id: lead.membershipId } }), "nor leave while leading jobs");

  const agencyJob = await db.job.create({ data: { accountId: agency.accountId, leadId: outsiderLead.membershipId, title: "Analyst", clientId: agency.clientId } });
  await assert.rejects(db.agencyClient.delete({ where: { id: agency.clientId } }), "a client that jobs name stays");

  // Deleting a whole account still takes its jobs, members and clients with it.
  await db.hiringAccount.delete({ where: { id: agency.accountId } });
  assert.equal(await db.job.count({ where: { id: agencyJob.id } }), 0);
});

test("leads see and edit the jobs they lead; the owner and admins see, edit and hand on every job", async () => {
  const { owner, accountId } = await ownerWithCompany(api.base, emails, accountIds);
  const admin = await signedInMember(api.base, emails, accountId, "admin");
  const leadA = await signedInMember(api.base, emails, accountId, "lead_hiring_manager");
  const leadB = await signedInMember(api.base, emails, accountId, "lead_hiring_manager");
  const member = await signedInMember(api.base, emails, accountId, "team_member");
  const create = async (token: string, title: string) => {
    const res = await call(api.base, jobsPath(accountId), { token, body: { title } });
    assert.equal(res.status, 201);
    return res.body.id as string;
  };
  const jobA = await create(leadA.accessToken, "Accountant");
  const jobB = await create(leadB.accessToken, "Driver");
  const jobOwner = await create(owner.accessToken, "Office manager");
  const titles = async (token: string, query = "") => {
    const res = await call(api.base, `${jobsPath(accountId)}${query}`, { token });
    assert.equal(res.status, 200);
    return jobListBody.parse(res.body).data.map((j) => j.title);
  };

  assert.deepEqual(await titles(owner.accessToken), ["Office manager", "Driver", "Accountant"], "newest first");
  assert.deepEqual(await titles(admin.accessToken), ["Office manager", "Driver", "Accountant"]);
  assert.deepEqual(await titles(leadA.accessToken), ["Accountant"], "a lead sees the jobs they lead");
  assert.deepEqual(await titles(member.accessToken), [], "team members aren't on any job yet");
  assert.deepEqual(await titles(owner.accessToken, `?leadId=${leadB.membershipId}`), ["Driver"]);
  assert.deepEqual(await titles(owner.accessToken, "?status=published"), []);
  const first = await call(api.base, `${jobsPath(accountId)}?limit=2`, { token: owner.accessToken });
  assert.equal(first.body.data.length, 2);
  const second = await call(api.base, `${jobsPath(accountId)}?limit=2&cursor=${first.body.nextCursor}`, { token: owner.accessToken });
  assert.deepEqual(second.body.data.map((j: { id: string }) => j.id), [jobA]);
  assert.equal(second.body.nextCursor, null);
  assert.equal("description" in first.body.data[0], false, "lists leave out the long fields");

  const path = (jobId: string) => `${jobsPath(accountId)}/${jobId}`;
  assert.equal((await call(api.base, path(jobA), { token: leadA.accessToken })).status, 200);
  assert.equal((await call(api.base, path(jobA), { token: admin.accessToken })).status, 200);
  assert.equal((await call(api.base, path(jobA), { token: leadB.accessToken })).status, 404, "another lead's job");
  assert.equal((await call(api.base, path(jobOwner), { token: member.accessToken })).status, 404);
  assert.equal((await call(api.base, path(A_V7_ID), { token: owner.accessToken })).status, 404);
  assert.equal((await call(api.base, path("not-an-id"), { token: owner.accessToken })).status, 400);

  // Only the fields sent change; null clears; a list replaces the old one.
  const edit = (token: string, jobId: string, body: Record<string, unknown>) => call(api.base, path(jobId), { token, method: "PATCH", body });
  const filled = await edit(leadA.accessToken, jobA, {
    categoryId: "accounting-finance",
    locationIds: ["NG-OY-ibadan", "NG-LA"],
    description: "Keep our books.",
    skills: ["Bookkeeping", "Sage"],
    payMin: 300_000,
    payMax: 400_000,
    payPeriod: "month",
  });
  assert.equal(filled.status, 200);
  assert.equal(filled.body.title, "Accountant", "kept");
  assert.deepEqual(filled.body.locations.map((l: { id: string }) => l.id), ["NG-LA", "NG-OY-ibadan"]);
  const changed = await edit(leadA.accessToken, jobA, { title: "Senior accountant", categoryId: null, description: null, locationIds: ["NG-FC"], skills: [] });
  assert.equal(changed.status, 200);
  const job = jobBody.parse(changed.body);
  assert.equal(job.title, "Senior accountant");
  assert.equal(job.category, null);
  assert.equal(job.description, null);
  assert.deepEqual(job.locations, [{ id: "NG-FC", name: "Abuja (FCT)", state: null }]);
  assert.deepEqual(job.skills, []);
  assert.deepEqual([job.payMin, job.payMax, job.payPeriod], [300_000, 400_000, "month"], "untouched");
  assert.equal((await edit(leadA.accessToken, jobA, { payMin: 500_000 })).status, 400, "pay stays in order with what's saved");

  // Changing what other fields depend on clears them, unless they're sent too.
  const remote = await edit(leadA.accessToken, jobA, { workArrangement: "remote", remoteCountries: ["NG", "GH"] });
  assert.deepEqual(remote.body.remoteCountries, ["NG", "GH"]);
  const onSite = await edit(leadA.accessToken, jobA, { workArrangement: "on_site" });
  assert.deepEqual(onSite.body.remoteCountries, []);
  const both = await edit(leadA.accessToken, jobA, { workArrangement: "on_site", remoteCountries: ["NG"] });
  assert.equal(both.status, 400);
  assert.equal(fieldOf(both), "remoteCountries");
  const external = await edit(leadA.accessToken, jobA, { applyMode: "external", externalUrl: "https://jobs.example.ng/9" });
  assert.equal(external.body.externalUrl, "https://jobs.example.ng/9");
  const back = await edit(leadA.accessToken, jobA, { applyMode: "on_platform" });
  assert.equal(back.body.externalUrl, null);
  assert.equal(fieldOf(await edit(leadA.accessToken, jobA, { externalUrl: "https://jobs.example.ng/9" })), "externalUrl");

  // Who may edit, and hand the job on.
  assert.equal((await edit(leadB.accessToken, jobA, { title: "Mine now" })).status, 404, "another lead's job");
  assert.equal((await edit(member.accessToken, jobA, { title: "Mine now" })).status, 403);
  assert.equal((await edit(leadA.accessToken, jobA, { leadId: leadB.membershipId })).status, 403, "a lead can't hand a job on");
  assert.equal(fieldOf(await edit(admin.accessToken, jobA, { leadId: member.membershipId })), "leadId");
  const handed = await edit(admin.accessToken, jobA, { leadId: leadB.membershipId });
  assert.equal(handed.status, 200);
  assert.equal(handed.body.lead.memberId, leadB.membershipId);
  assert.equal((await call(api.base, path(jobA), { token: leadA.accessToken })).status, 404, "the old lead no longer sees it");
  assert.deepEqual(await titles(leadB.accessToken), ["Driver", "Senior accountant"], "the new lead does");
  assert.equal((await call(api.base, path(jobB), { token: leadA.accessToken })).status, 404);
});

test("only drafts are deleted, a client that jobs name stays, and a departing lead's jobs pass on", async () => {
  const { owner } = await ownerWithCompany(api.base, emails, accountIds);
  const { accountId, clientId } = await agencyWithClient(owner);
  const ownerId = (await db.membership.findFirstOrThrow({ where: { accountId, role: "owner" } })).id;
  const admin = await signedInMember(api.base, emails, accountId, "admin");
  const [leadA, leadB, leadC, leadD] = [
    await signedInMember(api.base, emails, accountId, "lead_hiring_manager"),
    await signedInMember(api.base, emails, accountId, "lead_hiring_manager"),
    await signedInMember(api.base, emails, accountId, "lead_hiring_manager"),
    await signedInMember(api.base, emails, accountId, "lead_hiring_manager"),
  ];
  const member = await signedInMember(api.base, emails, accountId, "team_member");
  const create = async (token: string, body: Record<string, unknown>) => {
    const res = await call(api.base, jobsPath(accountId), { token, body });
    assert.equal(res.status, 201);
    return res.body.id as string;
  };
  const path = (jobId: string) => `${jobsPath(accountId)}/${jobId}`;
  const leadOf = async (jobId: string) => (await db.job.findUniqueOrThrow({ where: { id: jobId } })).leadId;

  // Deleting: drafts only, by the people who may edit the job.
  const draft = await create(leadA.accessToken, { title: "Temporary draft" });
  assert.equal((await call(api.base, path(draft), { token: leadB.accessToken, method: "DELETE" })).status, 404);
  assert.equal((await call(api.base, path(draft), { token: member.accessToken, method: "DELETE" })).status, 403);
  assert.equal((await call(api.base, path(draft), { token: leadA.accessToken, method: "DELETE" })).status, 204);
  assert.equal((await call(api.base, path(draft), { token: leadA.accessToken })).status, 404);
  const live = await create(owner.accessToken, { title: "Live job" });
  await db.job.update({ where: { id: live }, data: { status: "published", publishedAt: new Date(), deadline: new Date(Date.now() + 7 * 86_400_000) } });
  const notDraft = await call(api.base, path(live), { token: owner.accessToken, method: "DELETE" });
  assert.equal(notDraft.status, 409);
  assert.match(notDraft.body.error.message, /Only drafts/);

  // A client that jobs name can't be deleted until no job names it.
  const forClient = await create(admin.accessToken, { title: "Client job", clientId });
  const clientPath = `/v1/accounts/${accountId}/clients/${clientId}`;
  const inUse = await call(api.base, clientPath, { token: owner.accessToken, method: "DELETE" });
  assert.equal(inUse.status, 409);
  assert.match(inUse.body.error.message, /A job names this client/);
  await call(api.base, path(forClient), { token: admin.accessToken, method: "PATCH", body: { clientId: null } });
  await db.job.update({ where: { id: live }, data: { clientId: null } });
  assert.equal((await call(api.base, clientPath, { token: owner.accessToken, method: "DELETE" })).status, 204);

  // A removed lead's jobs pass to whoever removed them.
  const jobA = await create(leadA.accessToken, { title: "Led by A" });
  const removed = await call(api.base, `/v1/accounts/${accountId}/members/${leadA.membershipId}`, { token: admin.accessToken, method: "DELETE" });
  assert.equal(removed.status, 204);
  assert.equal(await leadOf(jobA), admin.membershipId);

  // A lead who leaves passes their jobs to the owner.
  const jobB = await create(leadB.accessToken, { title: "Led by B" });
  assert.equal((await call(api.base, `/v1/accounts/${accountId}/leave`, { token: leadB.accessToken, method: "POST" })).status, 204);
  assert.equal(await leadOf(jobB), ownerId);

  // A lead who becomes a team member passes their jobs to whoever changed the role.
  const jobC = await create(leadC.accessToken, { title: "Led by C" });
  const demoted = await call(api.base, `/v1/accounts/${accountId}/members/${leadC.membershipId}`, {
    token: owner.accessToken,
    method: "PATCH",
    body: { role: "team_member" },
  });
  assert.equal(demoted.status, 200);
  assert.equal(await leadOf(jobC), ownerId);
  assert.equal((await call(api.base, path(jobC), { token: leadC.accessToken })).status, 404, "they no longer see it");

  // Another role that can lead keeps the jobs, untouched.
  const jobD = await create(leadD.accessToken, { title: "Led by D" });
  const before = (await db.job.findUniqueOrThrow({ where: { id: jobD } })).updatedAt;
  const promoted = await call(api.base, `/v1/accounts/${accountId}/members/${leadD.membershipId}`, {
    token: owner.accessToken,
    method: "PATCH",
    body: { role: "admin" },
  });
  assert.equal(promoted.status, 200);
  const after = await db.job.findUniqueOrThrow({ where: { id: jobD } });
  assert.equal(after.leadId, leadD.membershipId);
  assert.deepEqual(after.updatedAt, before);
});

test("done when: a lead can create and edit a full draft", async () => {
  const { owner } = await ownerWithCompany(api.base, emails, accountIds);
  const { accountId, clientId } = await agencyWithClient(owner);
  const lead = await signedInMember(api.base, emails, accountId, "lead_hiring_manager");
  const other = await call(api.base, `/v1/accounts/${accountId}/clients`, { token: lead.accessToken, body: { name: "Abuja Logistics" } });
  assert.equal(other.status, 201);

  const draft = {
    title: "Warehouse supervisor",
    clientId,
    categoryId: "logistics-supply-chain",
    employmentType: "full_time",
    workArrangement: "on_site",
    locationIds: ["NG-OG-agbara", "NG-LA-apapa"],
    seniority: "mid",
    minYearsExperience: 3,
    description: "Run a busy warehouse.",
    responsibilities: ["Lead a team of 12", "Keep stock records"],
    mustHaves: ["3 years supervising a warehouse"],
    niceToHaves: ["Forklift licence"],
    skills: ["Inventory management", "Forklift operation"],
    educationLevel: "diploma",
    certifications: ["Forklift licence"],
    languages: ["English", "Yoruba"],
    payMin: 250_000,
    payMax: 350_000,
    currency: "NGN",
    payPeriod: "month",
    showPay: true,
    benefits: ["HMO", "Transport allowance"],
    deadline: inDays(21),
    openings: 1,
    coverLetter: "not_asked",
    profileInsteadOfCv: true,
    visaSponsorship: false,
    relocationSupport: false,
    applyMode: "on_platform",
  };
  const created = await call(api.base, jobsPath(accountId), { token: lead.accessToken, body: draft });
  assert.equal(created.status, 201);
  const job = jobBody.parse(created.body);
  assert.equal(job.lead.memberId, lead.membershipId);
  assert.equal(job.client?.id, clientId);
  assert.deepEqual(job.locations.map((l) => l.id), ["NG-LA-apapa", "NG-OG-agbara"]);

  // Every field changed in one edit.
  const changes = {
    title: "Warehouse manager",
    clientId: other.body.id,
    categoryId: "manufacturing-production",
    employmentType: "contract",
    workArrangement: "hybrid",
    locationIds: ["NG-RI-port-harcourt"],
    remoteCountries: ["NG"],
    remoteTimeZones: ["Africa/Lagos"],
    seniority: "manager",
    minYearsExperience: 6,
    description: "Run two warehouses.",
    responsibilities: ["Lead two teams"],
    mustHaves: ["6 years in warehousing"],
    niceToHaves: [],
    skills: ["Supply chain management"],
    educationLevel: "bachelors",
    certifications: [],
    languages: ["English"],
    payMin: 500_000,
    payMax: 700_000,
    currency: "USD",
    payPeriod: "year",
    showPay: false,
    benefits: ["Pension"],
    deadline: inDays(45),
    openings: 2,
    coverLetter: "required",
    profileInsteadOfCv: false,
    visaSponsorship: true,
    relocationSupport: true,
    applyMode: "external",
    externalUrl: "https://careers.example.ng/warehouse-manager",
  };
  const edited = await call(api.base, `${jobsPath(accountId)}/${job.id}`, { token: lead.accessToken, method: "PATCH", body: changes });
  assert.equal(edited.status, 200);
  const after = jobBody.parse(edited.body);
  const { clientId: newClient, categoryId, locationIds, ...plain } = changes;
  for (const [key, value] of Object.entries(plain)) assert.deepEqual(after[key as keyof typeof after], value, key);
  assert.equal(after.client?.id, newClient);
  assert.equal(after.category?.id, categoryId);
  assert.deepEqual(after.locations.map((l) => l.id), locationIds);

  const read = await call(api.base, `${jobsPath(accountId)}/${job.id}`, { token: lead.accessToken });
  assert.deepEqual(read.body, edited.body, "saved as shown");
  assert.equal(read.body.status, "draft");
});
