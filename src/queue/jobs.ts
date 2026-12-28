import type { QueueOptions } from "pg-boss";

/**
 * Every kind of background job: its name and the data it carries. Add a job here, give it
 * retry settings in QUEUES below, and a handler in ./handlers.ts. Job data is stored in the
 * database until the job is deleted, so keep it small and send ids, not personal data.
 */
export interface JobData {
  /** Proves the worker runs jobs: answers with the message. `fail: true` makes it throw. */
  "system.ping": { message: string; fail?: boolean };
}

export type JobName = keyof JobData;

/** How each job is retried and kept. pg-boss's defaults fill in anything left out. */
export const QUEUES: { [N in JobName]: QueueOptions } = {
  "system.ping": { retryLimit: 1, retryDelay: 1, expireInSeconds: 60, deleteAfterSeconds: 24 * 60 * 60 },
};
