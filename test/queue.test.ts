import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, test } from "node:test";
import { createBoss, prepareQueues, sendJob, stopQueue } from "../src/lib/queue.js";
import { QUEUES } from "../src/queue/jobs.js";

// The queue module against the test database. Jobs sent here start an hour from now, so a
// worker started by another test file never picks them up; they're deleted at the end.

const reader = createBoss("api");
const sent: string[] = [];

after(async () => {
  for (const jobId of sent) await reader.deleteJob("system.ping", jobId).catch(() => {});
  await reader.stop({ graceful: false });
  await stopQueue();
});

test("a job sent by the API is queued with its data and its queue's retry settings", async () => {
  await reader.start();
  const message = `hello ${randomUUID()}`;
  const jobId = await sendJob("system.ping", { message }, { startAfter: 3600 });
  sent.push(jobId);

  const job = await reader.getJobById<{ message: string }>("system.ping", jobId);
  assert.ok(job, "the job is in the queue");
  assert.equal(job.state, "created");
  assert.deepEqual(job.data, { message });
  assert.equal(job.retryLimit, QUEUES["system.ping"].retryLimit);
  assert.equal(job.expireInSeconds, QUEUES["system.ping"].expireInSeconds);
  assert.ok(job.startAfter.getTime() > Date.now() + 3000 * 1000, "waits until it's due");
  assert.match(jobId, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
});

test("starting puts each queue's settings back if they were changed in the database", async () => {
  await reader.start();
  await reader.updateQueue("system.ping", { retryLimit: 9 });
  assert.equal((await reader.getQueue("system.ping"))?.retryLimit, 9);

  await prepareQueues(reader);
  assert.equal((await reader.getQueue("system.ping"))?.retryLimit, QUEUES["system.ping"].retryLimit);
});
