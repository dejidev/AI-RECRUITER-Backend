import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { AwsClient } from "aws4fetch";
import { contentDisposition, MemoryStorage, s3Storage } from "../src/lib/storage.js";

// The storage module. No database and no network: S3 requests go to a fake `send`.

const SECRET = "test-secret-that-must-never-be-sent";
const settings = {
  endpoint: "https://storage.example.com",
  region: "auto",
  bucket: "ai-recruiter-dev",
  accessKeyId: "TESTKEYID",
  secretAccessKey: SECRET,
};
const sha256 = (data: Buffer) => createHash("sha256").update(data).digest("hex");

/** A fake fetch that records each request and answers with the given status. */
function fakeSend(status = 200, reply = "") {
  const sent: Request[] = [];
  const send = (async (request: Request) => {
    sent.push(request);
    return new Response(status === 204 ? null : reply, { status });
  }) as unknown as typeof fetch;
  return { sent, send };
}

test("the signing library reproduces AWS's published example of a signed link", async () => {
  // From AWS's Signature Version 4 docs: "Example: presigned URL".
  const client = new AwsClient({
    accessKeyId: "AKIAIOSFODNN7EXAMPLE",
    secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
    service: "s3",
    region: "us-east-1",
  });
  const signed = await client.sign("https://examplebucket.s3.amazonaws.com/test.txt?X-Amz-Expires=86400", {
    method: "GET",
    aws: { signQuery: true, datetime: "20130524T000000Z" },
  });
  assert.equal(
    new URL(signed.url).searchParams.get("X-Amz-Signature"),
    "aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404",
  );
});

test("S3 upload: a signed PUT at <endpoint>/<bucket>/<key> with the type and the body's hash", async () => {
  const { sent, send } = fakeSend();
  const body = Buffer.from("%PDF-1.4 resume bytes");
  await s3Storage(settings, { send }).put("docs/2026/12/abc.pdf", body, {
    contentType: "application/pdf",
    sha256: sha256(body),
  });

  assert.equal(sent.length, 1);
  const [request] = sent as [Request];
  assert.equal(request.method, "PUT");
  assert.equal(request.url, "https://storage.example.com/ai-recruiter-dev/docs/2026/12/abc.pdf");
  assert.equal(request.headers.get("content-type"), "application/pdf");
  assert.equal(request.headers.get("x-amz-content-sha256"), sha256(body), "storage checks the bytes");
  const auth = request.headers.get("authorization") ?? "";
  assert.match(auth, /^AWS4-HMAC-SHA256 Credential=TESTKEYID\/\d{8}\/auto\/s3\/aws4_request, /);
  // The body's hash is signed, so the bytes can't be swapped on the way.
  assert.match(auth, /SignedHeaders=host;x-amz-content-sha256;x-amz-date,/);
  assert.deepEqual(Buffer.from(await request.arrayBuffer()), body);
  assert.ok(![...request.headers.values()].some((v) => v.includes(SECRET)), "the secret is never sent");
});

test("S3 delete: a signed DELETE; a refusal becomes an error without the secret", async () => {
  const ok = fakeSend(204);
  await s3Storage(settings, { send: ok.send }).delete("docs/2026/12/abc.pdf");
  assert.equal(ok.sent[0]?.method, "DELETE");
  assert.equal(ok.sent[0]?.url, "https://storage.example.com/ai-recruiter-dev/docs/2026/12/abc.pdf");

  const refused = fakeSend(403, "<Error><Code>SignatureDoesNotMatch</Code></Error>");
  const body = Buffer.from("x");
  await assert.rejects(
    s3Storage(settings, { send: refused.send }).put("docs/x.pdf", body, { contentType: "application/pdf", sha256: sha256(body) }),
    (err: Error) =>
      /^Storage upload failed for docs\/x\.pdf: HTTP 403 .*SignatureDoesNotMatch/.test(err.message) &&
      !err.message.includes(SECRET),
  );
});

test("S3 requests are tried again when there's no reply or storage is busy, but not when refused", async () => {
  /** A fake fetch that answers with the given statuses in turn; "no reply" throws like a dropped connection. */
  function scripted(script: (number | "no reply")[]) {
    const sent: Request[] = [];
    const send = (async (request: Request) => {
      sent.push(request);
      const next = script[sent.length - 1] ?? 200;
      if (next === "no reply") throw new TypeError("fetch failed");
      return new Response("", { status: next });
    }) as unknown as typeof fetch;
    return { send, sent };
  }
  const body = Buffer.from("resume bytes");
  const put = (send: typeof fetch) =>
    s3Storage(settings, { send, retryDelaysMs: [0, 0] }).put("docs/x.pdf", body, {
      contentType: "application/pdf",
      sha256: sha256(body),
    });

  const flaky = scripted(["no reply", 503, 200]);
  await put(flaky.send);
  assert.equal(flaky.sent.length, 3);
  assert.deepEqual(Buffer.from(await flaky.sent[2]!.arrayBuffer()), body, "the last try still sends the whole file");

  const down = scripted(["no reply", "no reply", "no reply", 200]);
  await assert.rejects(put(down.send), /^Error: Storage upload failed for docs\/x\.pdf: fetch failed$/);
  assert.equal(down.sent.length, 3, "gives up after three tries");

  const busy = scripted([429, 500, 502, 200]);
  await assert.rejects(put(busy.send), /HTTP 502/);
  assert.equal(busy.sent.length, 3);

  const refused = scripted([403, 200]);
  await assert.rejects(put(refused.send), /HTTP 403/);
  assert.equal(refused.sent.length, 1, "a refusal is final");
});

test("S3 download links: signed in the URL, valid for the given time, and always a download", async () => {
  const { sent, send } = fakeSend();
  const link = new URL(
    await s3Storage(settings, { send }).downloadUrl("docs/2026/12/abc.pdf", {
      filename: "Ada Obi CV.pdf",
      expiresInSeconds: 300,
    }),
  );

  assert.equal(sent.length, 0, "making a link sends nothing");
  assert.equal(link.origin + link.pathname, "https://storage.example.com/ai-recruiter-dev/docs/2026/12/abc.pdf");
  const params = link.searchParams;
  assert.equal(params.get("X-Amz-Expires"), "300");
  assert.equal(params.get("X-Amz-Algorithm"), "AWS4-HMAC-SHA256");
  assert.match(params.get("X-Amz-Credential") ?? "", /^TESTKEYID\/\d{8}\/auto\/s3\/aws4_request$/);
  assert.equal(params.get("X-Amz-SignedHeaders"), "host");
  assert.match(params.get("X-Amz-Signature") ?? "", /^[0-9a-f]{64}$/);
  assert.equal(params.get("response-content-disposition"), contentDisposition("Ada Obi CV.pdf"));
  assert.ok(!link.href.includes(SECRET));
});

test("download names keep their letters but lose quotes, slashes and control characters", () => {
  assert.equal(contentDisposition("Ada Obi CV.pdf"), `attachment; filename="Ada Obi CV.pdf"; filename*=UTF-8''Ada%20Obi%20CV.pdf`);
  assert.equal(
    contentDisposition("Résumé Ọlá.docx"),
    `attachment; filename="R_sum_ _l_.docx"; filename*=UTF-8''R%C3%A9sum%C3%A9%20%E1%BB%8Cl%C3%A1.docx`,
  );
  const hostile = contentDisposition('cv"\r\nSet-Cookie: x=1/../a.pdf');
  assert.doesNotMatch(hostile, /[\r\n]/);
  assert.equal(hostile.split('"').length, 3, "only the two quotes around the name");
  assert.match(hostile, /filename="cv___Set-Cookie: x=1_\.\._a\.pdf"/);
  assert.equal(contentDisposition("   "), `attachment; filename="download"; filename*=UTF-8''download`);
});

test("memory storage keeps files, checks their hash, and makes links in the same shape", async () => {
  const memory = new MemoryStorage();
  const body = Buffer.from("hello");
  await memory.put("docs/a.pdf", body, { contentType: "application/pdf", sha256: sha256(body) });
  assert.deepEqual(memory.files.get("docs/a.pdf"), { body, contentType: "application/pdf" });

  await assert.rejects(
    memory.put("docs/b.pdf", body, { contentType: "application/pdf", sha256: sha256(Buffer.from("other")) }),
    /doesn't match its SHA-256/,
  );

  const link = new URL(await memory.downloadUrl("docs/a.pdf", { filename: "a.pdf", expiresInSeconds: 300 }));
  assert.equal(link.searchParams.get("X-Amz-Expires"), "300");
  assert.equal(link.searchParams.get("response-content-disposition"), contentDisposition("a.pdf"));

  await memory.delete("docs/a.pdf");
  await memory.delete("docs/a.pdf"); // already gone: not an error
  assert.equal(memory.files.size, 0);
});

test("STORAGE_DRIVER=s3 refuses to start without its settings, naming each missing one", () => {
  const base = { ...process.env };
  for (const name of ["STORAGE_DRIVER", "STORAGE_BUCKET", "AWS_ENDPOINT_URL_S3", "AWS_REGION", "AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY"]) {
    delete base[name];
  }
  const start = (extra: Record<string, string>) =>
    spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", 'await import("./src/env.ts")'], {
      env: { ...base, ...extra },
      encoding: "utf8",
    });

  const partial = start({ STORAGE_DRIVER: "s3", AWS_REGION: "auto" });
  assert.equal(partial.status, 1);
  for (const name of ["STORAGE_BUCKET", "AWS_ENDPOINT_URL_S3", "AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY"]) {
    assert.match(partial.stderr, new RegExp(`${name}[\\s\\S]*?required when STORAGE_DRIVER=s3|required when STORAGE_DRIVER=s3[\\s\\S]*?${name}`));
  }
  assert.doesNotMatch(partial.stderr, /AWS_REGION/, "the one that is set isn't listed");

  assert.equal(start({}).status, 1, "STORAGE_DRIVER itself is required");
  const complete = start({
    STORAGE_DRIVER: "s3",
    STORAGE_BUCKET: "b",
    AWS_ENDPOINT_URL_S3: "https://storage.example.com/",
    AWS_REGION: "auto",
    AWS_ACCESS_KEY_ID: "id",
    AWS_SECRET_ACCESS_KEY: "secret",
  });
  assert.equal(complete.status, 0, complete.stderr);
});
