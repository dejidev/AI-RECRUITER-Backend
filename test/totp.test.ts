import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { decrypt, derivedKey, encrypt } from "../src/lib/encryption.js";
import { base32, codeAt, matchingStep, otpauthUrl, stepAt } from "../src/lib/totp.js";

// Authenticator codes (RFC 6238), and encrypting the secrets they come from.

// RFC 6238's SHA-1 secret, and its published codes (the last 6 of its 8 digits).
const RFC_SECRET = Buffer.from("12345678901234567890");
const RFC_CODES: [number, string][] = [
  [59, "287082"],
  [1111111109, "081804"],
  [1111111111, "050471"],
  [1234567890, "005924"],
  [2000000000, "279037"],
  [20000000000, "353130"],
];

test("codes match RFC 6238's published examples", () => {
  for (const [seconds, code] of RFC_CODES) {
    assert.equal(codeAt(RFC_SECRET, stepAt(new Date(seconds * 1000))), code, `at ${seconds}`);
  }
});

test("secrets are base32 without padding, as authenticator apps expect", () => {
  // RFC 4648's examples, without the padding.
  assert.equal(base32(Buffer.from("f")), "MY");
  assert.equal(base32(Buffer.from("foob")), "MZXW6YQ");
  assert.equal(base32(Buffer.from("foobar")), "MZXW6YTBOI");
  assert.equal(base32(RFC_SECRET), "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
});

test("a code works for its 30 seconds and one step either side, and never twice", () => {
  const now = new Date(1111111111 * 1000);
  const step = stepAt(now);
  assert.equal(matchingStep(RFC_SECRET, codeAt(RFC_SECRET, step), now, null), step);
  assert.equal(matchingStep(RFC_SECRET, codeAt(RFC_SECRET, step - 1), now, null), step - 1, "a slow phone");
  assert.equal(matchingStep(RFC_SECRET, codeAt(RFC_SECRET, step + 1), now, null), step + 1, "a fast phone");
  assert.equal(matchingStep(RFC_SECRET, codeAt(RFC_SECRET, step - 2), now, null), null, "too old");
  assert.equal(matchingStep(RFC_SECRET, codeAt(RFC_SECRET, step + 2), now, null), null, "too far ahead");

  assert.equal(matchingStep(RFC_SECRET, codeAt(RFC_SECRET, step), now, step), null, "used already");
  assert.equal(matchingStep(RFC_SECRET, codeAt(RFC_SECRET, step - 1), now, step), null, "older than one used");
  assert.equal(matchingStep(RFC_SECRET, codeAt(RFC_SECRET, step + 1), now, step), step + 1, "a later one still works");

  for (const bad of ["", "12345", "1234567", "12345a", " 050471"]) {
    assert.equal(matchingStep(RFC_SECRET, bad, now, null), null, JSON.stringify(bad));
  }
});

test("the QR code link names the app and the account, and carries the secret", () => {
  assert.equal(
    otpauthUrl(RFC_SECRET, "ada+jobs@test.example"),
    "otpauth://totp/AI%20Recruiter:ada%2Bjobs%40test.example?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=AI%20Recruiter",
  );
});

test("encrypted secrets decrypt only with the same context, and not after any change", () => {
  const secret = Buffer.from("a secret worth keeping");
  const sealed = encrypt(secret, "two-step secret for user 1");
  assert.match(sealed, /^v1\.[\w-]+$/);
  assert.notEqual(encrypt(secret, "two-step secret for user 1"), sealed, "a new IV each time");
  assert.deepEqual(decrypt(sealed, "two-step secret for user 1"), secret);

  assert.throws(() => decrypt(sealed, "two-step secret for user 2"), "copied to another user");
  const bytes = Buffer.from(sealed.slice(3), "base64url");
  bytes[bytes.length - 1] = (bytes[bytes.length - 1] ?? 0) ^ 1;
  assert.throws(() => decrypt(`v1.${bytes.toString("base64url")}`, "two-step secret for user 1"), "changed");
  assert.throws(() => decrypt(`v2.${sealed.slice(3)}`, "two-step secret for user 1"), /unknown encryption version/);

  assert.equal(derivedKey("recovery codes").length, 32);
  assert.notDeepEqual(derivedKey("recovery codes"), derivedKey("something else"));
});

test("ENCRYPTION_KEY is required and must be 32 bytes in base64, or the app stops at startup", () => {
  const start = (key: string | undefined) =>
    spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", 'await import("./src/env.ts")'], {
      env: { ...process.env, ENCRYPTION_KEY: key },
      encoding: "utf8",
    });
  for (const bad of [undefined, "", "too-short", Buffer.alloc(31).toString("base64"), Buffer.alloc(33).toString("base64")]) {
    const res = start(bad);
    assert.equal(res.status, 1, `refused: ${bad}`);
    assert.match(res.stderr, /ENCRYPTION_KEY/);
  }
  assert.equal(start(Buffer.alloc(32, 7).toString("base64")).status, 0);
});
