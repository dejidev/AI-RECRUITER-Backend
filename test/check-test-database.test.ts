import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";

// The check `npm test` runs before touching a database. No database: the URLs are fake.

const { DATABASE_URL: _url, DATABASE_URL_UNPOOLED: _unpooled, ...otherSettings } = process.env;

function check(urls: { DATABASE_URL?: string; DATABASE_URL_UNPOOLED?: string }) {
  const run = spawnSync(process.execPath, ["--import", "tsx", "test/check-test-database.ts"], {
    env: { ...otherSettings, ...urls },
    encoding: "utf8",
  });
  return { status: run.status, stderr: run.stderr };
}

const url = (database: string) => `postgresql://user:password@db.example.com/${database}?sslmode=require`;

test("allows databases whose names end in _test", () => {
  assert.equal(check({ DATABASE_URL: url("ai_recruiter_test") }).status, 0);
  assert.equal(
    check({ DATABASE_URL: url("ai_recruiter_test"), DATABASE_URL_UNPOOLED: url("ai_recruiter_test") }).status,
    0,
  );
});

test("refuses any other database, naming it but never printing the URL", () => {
  const run = check({ DATABASE_URL: url("neondb") });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /DATABASE_URL points at the database "neondb"/);
  assert.doesNotMatch(run.stderr, /password|db\.example\.com/);
});

test("refuses when the migrations URL points elsewhere, even if the app's URL is fine", () => {
  const run = check({ DATABASE_URL: url("ai_recruiter_test"), DATABASE_URL_UNPOOLED: url("neondb") });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /DATABASE_URL_UNPOOLED points at the database "neondb"/);
});

test("refuses when DATABASE_URL is missing or not a URL", () => {
  assert.match(check({}).stderr, /DATABASE_URL is not set/);
  assert.match(check({ DATABASE_URL: "not a url" }).stderr, /DATABASE_URL is not a valid URL/);
});
