import type { QueueOptions } from "pg-boss";
import type { TwoStepEvent } from "../emails/account.js";

/**
 * Every kind of background job: its name and the data it carries. Add a job here, give it
 * retry settings in QUEUES below, and a handler in ./handlers.ts. Job data is stored in the
 * database until the job is deleted, so keep it small and send ids, not personal data.
 */
export interface JobData {
  /** Proves the worker runs jobs: answers with the message. `fail: true` makes it throw. */
  "system.ping": { message: string; fail?: boolean };
  /** Emails a link to confirm the user's current address, unless it is confirmed already. */
  "email.verify-address": { userId: string };
  /** Tells an account's owner that someone tried to sign up with their address. */
  "email.sign-up-attempt": { userId: string };
  /** Emails a link to set a new password. */
  "email.password-reset": { userId: string };
  /** Tells an account's owner that its password was reset or changed. */
  "email.password-changed": { userId: string; how: "reset" | "change" };
  /** Tells an account's owner that wrong passwords locked its sign-in. */
  "email.account-locked": { userId: string };
  /** Tells an account's owner about a sign-in from a new device. `at` is when, as an ISO time. */
  "email.new-sign-in": { userId: string; sessionId: string; at: string };
  /**
   * Emails a link to confirm a new address to that address. It carries the address, which
   * is stored nowhere else until the link is made; the job is deleted a day later.
   */
  "email.change-email": { userId: string; newEmail: string };
  /** Tells the owner of an address that someone tried to change another account's email to it. */
  "email.email-taken": { userId: string };
  /** Tells the old address that the email changed, with a link to undo it. */
  "email.email-changed": { userId: string; oldEmail: string; newEmail: string };
  /** Confirms to the restored address that an email change was undone. */
  "email.email-change-undone": { userId: string };
  /** Tells the owner about a change to two-step verification. */
  "email.two-step": { userId: string; event: TwoStepEvent };
  /** Emails an invitation to join a hiring account to the address it is for. */
  "email.invitation": { invitationId: string };
  /** Tells the new owner, or the previous one, that a hiring account's ownership moved. */
  "email.ownership-transferred": { accountId: string; previousOwnerId: string; newOwnerId: string; to: "previous" | "new" };
  /** Emails a domain verification code to the address at the account's domain. */
  "email.domain-code": { verificationId: string };
  /** Tells the owner and admins about a join request, or that someone joined by their email's domain. */
  "email.join-request": { joinRequestId: string };
  /** Tells the person who asked how their join request was answered. */
  "email.join-request-answered": { joinRequestId: string };
  /** Expires jobs whose deadline day has ended. Queued every hour by the schedule below. */
  "jobs.expire": Record<string, never>;
}

export type JobName = keyof JobData;

/** How each job is retried and kept. pg-boss's defaults fill in anything left out. */
const DAY = 24 * 60 * 60;

/** Emails: up to 5 more tries over about 15 minutes, for an email provider that is down for a while. */
const EMAIL: QueueOptions = { retryLimit: 5, retryDelay: 30, retryBackoff: true, expireInSeconds: 120, deleteAfterSeconds: DAY };

export const QUEUES: { [N in JobName]: QueueOptions } = {
  "system.ping": { retryLimit: 1, retryDelay: 1, expireInSeconds: 60, deleteAfterSeconds: DAY },
  "email.verify-address": EMAIL,
  "email.sign-up-attempt": EMAIL,
  "email.password-reset": EMAIL,
  "email.password-changed": EMAIL,
  "email.account-locked": EMAIL,
  "email.new-sign-in": EMAIL,
  "email.change-email": EMAIL,
  "email.email-taken": EMAIL,
  "email.email-changed": EMAIL,
  "email.email-change-undone": EMAIL,
  "email.two-step": EMAIL,
  "email.invitation": EMAIL,
  "email.ownership-transferred": EMAIL,
  "email.domain-code": EMAIL,
  "email.join-request": EMAIL,
  "email.join-request-answered": EMAIL,
  // Each run catches up on everything due, so a failed one only waits for the next.
  "jobs.expire": { retryLimit: 2, retryDelay: 60, expireInSeconds: 300, deleteAfterSeconds: DAY },
};

/** Jobs the worker queues for itself on a timetable: cron expressions in Lagos time. */
export const SCHEDULES: { name: JobName; cron: string }[] = [
  // At the start of every hour: a job leaves the job board within an hour of its deadline day ending.
  { name: "jobs.expire", cron: "0 * * * *" },
];
