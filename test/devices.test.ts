import assert from "node:assert/strict";
import { after, test } from "node:test";
import { db } from "../src/lib/db.js";
import { pageBody } from "../src/lib/pagination.js";
import { describeDevice } from "../src/lib/user-agent.js";
import { sessionBody } from "../src/schemas/me.schema.js";
import { call, refreshCookie, signIn, signedInUser, startApi, TEST_PASSWORD, testEmails } from "./api.js";

// The device list, signing out one device, and signing out everywhere.

const api = startApi();
const emails = testEmails("devices");

after(async () => {
  await api.close();
  await db.user.deleteMany({ where: { email: { in: emails.all } } });
  await db.$disconnect();
});

const CHROME_WINDOWS =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const SAFARI_IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";

/** Signs in from a browser that describes itself with this user agent. */
async function signInFrom(email: string, userAgent: string) {
  const res = await call(api.base, "/v1/auth/sign-in", {
    body: { email, password: TEST_PASSWORD },
    headers: { "User-Agent": userAgent },
  });
  assert.equal(res.status, 200);
  return { accessToken: res.body.accessToken as string, refreshToken: refreshCookie(res)!.value };
}

const getMe = (token: string) => call(api.base, "/v1/me", { token });
const sessions = (token: string | undefined, query = "") => call(api.base, `/v1/me/sessions${query}`, { token });
const endSession = (token: string, id: string) => call(api.base, `/v1/me/sessions/${id}`, { method: "DELETE", token });
const refresh = (refreshToken: string) => call(api.base, "/v1/auth/refresh", { method: "POST", refreshToken });

test("a device is described by its browser and system", () => {
  const cases: [string | null, string][] = [
    [CHROME_WINDOWS, "Chrome on Windows"],
    [SAFARI_IPHONE, "Safari on iPhone"],
    ["Mozilla/5.0 (Linux; Android 14; SM-A146P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36", "Chrome on Android"],
    ["Mozilla/5.0 (Linux; Android 14; SM-A146P) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/27.0 Chrome/125.0.0.0 Mobile Safari/537.36", "Samsung Internet on Android"],
    [`${CHROME_WINDOWS} Edg/131.0.0.0`, "Edge on Windows"],
    [`${CHROME_WINDOWS} OPR/115.0.0.0`, "Opera on Windows"],
    ["Mozilla/5.0 (X11; Ubuntu; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0", "Firefox on Linux"],
    ["Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15", "Safari on macOS"],
    ["curl/8.5.0", "Unknown device"],
    [null, "Unknown device"],
  ];
  for (const [userAgent, expected] of cases) assert.equal(describeDevice(userAgent), expected, String(userAgent));
});

test("the device list shows each signed-in device, newest first, with this one marked, one page at a time", async () => {
  const first = await signedInUser(api.base, emails);
  await signInFrom(first.email, CHROME_WINDOWS);
  const phone = await signInFrom(first.email, SAFARI_IPHONE);
  await signedInUser(api.base, emails); // someone else's sessions mustn't show

  const res = await sessions(phone.accessToken);
  assert.equal(res.status, 200);
  assert.ok(pageBody(sessionBody).safeParse(res.body).success, "matches the API docs");
  const { data } = res.body;
  assert.equal(data.length, 3);
  assert.deepEqual(
    data.map((s: { device: string; current: boolean }) => [s.device, s.current]),
    [["Safari on iPhone", true], ["Chrome on Windows", false], [data[2].device, false]],
  );
  assert.equal(data[2].id, first.sessionId, "the first sign-in comes last");
  assert.ok(data[0].ipAddress, "with the IP address");
  assert.equal(res.body.nextCursor, null);

  const page1 = await sessions(phone.accessToken, "?limit=2");
  assert.equal(page1.body.data.length, 2);
  assert.equal(page1.body.nextCursor, page1.body.data[1].id);
  const page2 = await sessions(phone.accessToken, `?limit=2&cursor=${page1.body.nextCursor}`);
  assert.deepEqual(page2.body.data.map((s: { id: string }) => s.id), [first.sessionId]);
  assert.equal(page2.body.nextCursor, null);

  assert.equal((await sessions(undefined)).status, 401, "needs a signed-in user");
});

test("one device can sign out another; someone else's session or an unknown one is 404", async () => {
  const laptop = await signedInUser(api.base, emails);
  const phone = await signIn(api.base, laptop.email);
  const stranger = await signedInUser(api.base, emails);

  assert.equal((await endSession(phone.accessToken, laptop.sessionId)).status, 204);
  assert.equal((await getMe(laptop.accessToken)).status, 401, "its access token stops at once");
  assert.equal((await refresh(laptop.refreshToken)).status, 401, "and its refresh token");
  assert.equal((await getMe(phone.accessToken)).status, 200, "this device carries on");

  const theirs = await endSession(phone.accessToken, stranger.sessionId);
  assert.equal(theirs.status, 404);
  assert.equal(theirs.body.error.code, "NOT_FOUND");
  assert.equal((await getMe(stranger.accessToken)).status, 200, "their session is untouched");
  assert.equal((await endSession(phone.accessToken, laptop.sessionId)).status, 404, "already signed out");
  assert.equal((await endSession(phone.accessToken, "not-an-id")).status, 400);
});

test("signing out everywhere ends every session, this one included, and clears the cookie", async () => {
  const laptop = await signedInUser(api.base, emails);
  const phone = await signIn(api.base, laptop.email);
  const stranger = await signedInUser(api.base, emails);

  const res = await call(api.base, "/v1/auth/sign-out-everywhere", { method: "POST", token: laptop.accessToken });
  assert.equal(res.status, 204);
  assert.equal(refreshCookie(res)?.value, "", "clears the refresh cookie");
  for (const device of [laptop, phone]) {
    assert.equal((await getMe(device.accessToken)).status, 401);
    assert.equal((await refresh(device.refreshToken)).status, 401);
  }
  assert.equal(await db.session.count({ where: { userId: laptop.userId } }), 0);
  assert.equal((await getMe(stranger.accessToken)).status, 200, "other people stay signed in");

  const again = await call(api.base, "/v1/auth/sign-out-everywhere", { method: "POST" });
  assert.equal(again.status, 401, "needs a signed-in user");
});
