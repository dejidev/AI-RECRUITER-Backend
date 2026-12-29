import assert from "node:assert/strict";
import { after, test } from "node:test";
import { db } from "../src/lib/db.js";
import { DEFAULT_EMAIL_TOPICS } from "../src/services/notification-settings.service.js";
import { call, signedInUser, startApi, testEmails } from "./api.js";

// Notification settings: which emails a user wants, by topic.

const api = startApi();
const emails = testEmails("notifications");

after(async () => {
  await api.close();
  await db.user.deleteMany({ where: { email: { in: emails.all } } });
  await db.$disconnect();
});

const PATH = "/v1/me/notification-settings";
const read = (accessToken: string) => call(api.base, PATH, { token: accessToken });
const change = (accessToken: string, body: unknown) => call(api.base, PATH, { method: "PATCH", token: accessToken, body });

test("before any change, every topic has its default: all on but product news", async () => {
  const user = await signedInUser(api.base, emails);
  assert.deepEqual(DEFAULT_EMAIL_TOPICS, {
    applicationUpdates: true,
    newApplicants: true,
    interviewReminders: true,
    productNews: false,
  });

  const res = await read(user.accessToken);
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { email: DEFAULT_EMAIL_TOPICS });
  assert.equal(await db.notificationSettings.count({ where: { userId: user.userId } }), 0, "no row until a change");

  assert.equal((await call(api.base, PATH)).status, 401);
  assert.equal((await call(api.base, PATH, { method: "PATCH", body: { email: { productNews: true } } })).status, 401);
});

test("a change sets only the topics sent, and the others keep the table's defaults", async () => {
  const user = await signedInUser(api.base, emails);

  const first = await change(user.accessToken, { email: { productNews: true } });
  assert.equal(first.status, 200);
  assert.deepEqual(first.body, { email: { ...DEFAULT_EMAIL_TOPICS, productNews: true } });

  const second = await change(user.accessToken, { email: { newApplicants: false, interviewReminders: false } });
  assert.equal(second.status, 200);
  const expected = { email: { ...DEFAULT_EMAIL_TOPICS, productNews: true, newApplicants: false, interviewReminders: false } };
  assert.deepEqual(second.body, expected);
  assert.deepEqual((await read(user.accessToken)).body, expected);

  // Another user's settings are their own.
  const other = await signedInUser(api.base, emails);
  assert.deepEqual((await read(other.accessToken)).body, { email: DEFAULT_EMAIL_TOPICS });
});

test("a change needs at least one known topic, each on or off", async () => {
  const user = await signedInUser(api.base, emails);
  for (const body of [
    {},
    { email: {} },
    { email: { productNews: "yes" } },
    { email: { securityAlerts: false } },
    { email: { productNews: true }, sms: {} },
  ]) {
    const res = await change(user.accessToken, body);
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.equal(res.body.error.code, "VALIDATION_FAILED");
  }
  assert.equal(await db.notificationSettings.count({ where: { userId: user.userId } }), 0, "nothing was saved");
});
