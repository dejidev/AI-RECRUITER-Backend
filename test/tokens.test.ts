import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { afterEach, mock, test } from "node:test";
import jwt from "jsonwebtoken";
import { env } from "../src/env.js";
import {
  ACCESS_TOKEN_SECONDS,
  makeRefreshToken,
  newTokenSecret,
  readRefreshToken,
  refreshTokenIsGenuine,
  signAccessToken,
  verifyAccessToken,
} from "../src/lib/tokens.js";

// The tokens themselves, without the database. How sessions use them is tested in
// test/auth.test.ts.

afterEach(() => mock.timers.reset());

const claims = () => ({ userId: randomUUID(), sessionId: randomUUID(), staff: false });

test("an access token gives back its user, session and staff flag, and lasts 15 minutes", () => {
  const c = claims();
  const token = signAccessToken(c);
  assert.deepEqual(verifyAccessToken(token), c);
  assert.deepEqual(verifyAccessToken(signAccessToken({ ...c, staff: true })), { ...c, staff: true });

  const { iat, exp } = jwt.decode(token) as { iat: number; exp: number };
  assert.equal(exp - iat, ACCESS_TOKEN_SECONDS);
  assert.equal(ACCESS_TOKEN_SECONDS, 15 * 60);
});

test("an access token stops working when it expires", () => {
  const token = signAccessToken(claims());
  mock.timers.enable({ apis: ["Date"], now: Date.now() + (ACCESS_TOKEN_SECONDS + 5) * 1000 });
  assert.equal(verifyAccessToken(token), null);
});

test("forged, altered or foreign access tokens are refused", () => {
  const c = claims();
  const token = signAccessToken(c);
  const [header, payload, sig] = token.split(".") as [string, string, string];
  const options = { subject: c.userId, issuer: "ai-recruiter", audience: "ai-recruiter-api", expiresIn: 60 };

  // A changed payload with the old signature.
  const changed = Buffer.from(JSON.stringify({ ...jwt.decode(token) as object, staff: true })).toString("base64url");
  assert.equal(verifyAccessToken(`${header}.${changed}.${sig}`), null, "altered payload");
  // Signed with JWT_SECRET itself rather than the key derived from it, or with another secret.
  assert.equal(verifyAccessToken(jwt.sign({ sid: c.sessionId, staff: false }, env.JWT_SECRET, options)), null, "raw secret");
  assert.equal(verifyAccessToken(jwt.sign({ sid: c.sessionId, staff: false }, "x".repeat(48), options)), null, "other secret");
  // No signature at all.
  const none = `${Buffer.from('{"alg":"none","typ":"JWT"}').toString("base64url")}.${payload}.`;
  assert.equal(verifyAccessToken(none), null, "alg none");
  // Junk.
  for (const junk of ["", "abc", "a.b.c", `${header}.${payload}`]) assert.equal(verifyAccessToken(junk), null, junk);
});

test("a refresh token names its session and generation, and only its session's secret matches it", () => {
  const sessionId = randomUUID();
  const secret = newTokenSecret();
  assert.equal(secret.length, 32);

  const token = makeRefreshToken(sessionId, 7, secret);
  const read = readRefreshToken(token);
  assert.ok(read);
  assert.equal(read.sessionId, sessionId);
  assert.equal(read.generation, 7);
  assert.ok(refreshTokenIsGenuine(read, secret));

  assert.equal(refreshTokenIsGenuine(read, newTokenSecret()), false, "another session's secret");
  assert.equal(refreshTokenIsGenuine({ ...read, generation: 8 }, secret), false, "a changed generation");
  assert.equal(refreshTokenIsGenuine({ ...read, sessionId: randomUUID() }, secret), false, "a changed session");
  assert.notEqual(makeRefreshToken(sessionId, 8, secret), token, "each generation has its own token");
  assert.equal(makeRefreshToken(sessionId, 7, secret), token, "the same generation gives the same token");
});

test("strings not shaped like refresh tokens are refused before any lookup", () => {
  const good = makeRefreshToken(randomUUID(), 0, newTokenSecret());
  const [sessionId, , sig] = good.split(".") as [string, string, string];
  assert.ok(readRefreshToken(good));
  for (const bad of [
    "",
    "abc",
    `${sessionId}.01.${sig}`,
    `${sessionId}.-1.${sig}`,
    `${sessionId}.1234567890.${sig}`,
    `${sessionId}.0.${sig.slice(1)}`,
    `${sessionId}.0.${sig}.extra`,
    `${sessionId.toUpperCase()}.0.${sig}`,
    `not-a-session.0.${sig}`,
  ]) {
    assert.equal(readRefreshToken(bad), null, bad);
  }
});
