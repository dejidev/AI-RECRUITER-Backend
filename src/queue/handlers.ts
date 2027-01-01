import type { Job } from "pg-boss";
import {
  sendAccountLockedEmail,
  sendEmailChangedNotice,
  sendEmailChangeLink,
  sendEmailChangeUndoneEmail,
  sendEmailTakenNotice,
  sendTwoStepEmail,
  sendNewSignInEmail,
  sendPasswordChangedEmail,
  sendPasswordResetEmail,
  sendSignUpAttemptEmail,
  sendVerificationEmail,
} from "../services/account-emails.service.js";
import { sendInvitationEmail } from "../services/invitations.service.js";
import { expireJobs } from "../services/job-lifecycle.service.js";
import { sendOwnershipTransferredEmail } from "../services/members.service.js";
import { sendJoinRequestAnsweredEmail, sendJoinRequestEmail } from "../services/join-requests.service.js";
import { sendDomainCodeEmail } from "../services/verification.service.js";
import type { JobData, JobName } from "./jobs.js";

/** Does one job. What it returns is saved as the job's output. */
export type Handler<N extends JobName> = (job: Job<JobData[N]>) => Promise<unknown>;

/**
 * What the worker does for each job. Handlers call services, never controllers, and throw
 * to fail: the queue retries the job as its settings in ./jobs.ts say.
 */
export const handlers: { [N in JobName]: Handler<N> } = {
  "system.ping": async (job) => {
    if (job.data.fail) throw new Error(`Ping ${job.id} failed on purpose`);
    return { pong: job.data.message };
  },
  "email.verify-address": (job) => sendVerificationEmail(job.data.userId),
  "email.sign-up-attempt": (job) => sendSignUpAttemptEmail(job.data.userId, job.id),
  "email.password-reset": (job) => sendPasswordResetEmail(job.data.userId),
  "email.password-changed": (job) => sendPasswordChangedEmail(job.data.userId, job.data.how, job.id),
  "email.account-locked": (job) => sendAccountLockedEmail(job.data.userId, job.id),
  "email.new-sign-in": (job) => sendNewSignInEmail(job.data.userId, job.data.sessionId, job.data.at, job.id),
  "email.change-email": (job) => sendEmailChangeLink(job.data.userId, job.data.newEmail),
  "email.email-taken": (job) => sendEmailTakenNotice(job.data.userId, job.id),
  "email.email-changed": (job) => sendEmailChangedNotice(job.data.userId, job.data.oldEmail, job.data.newEmail),
  "email.email-change-undone": (job) => sendEmailChangeUndoneEmail(job.data.userId, job.id),
  "email.two-step": (job) => sendTwoStepEmail(job.data.userId, job.data.event, job.id),
  "email.invitation": (job) => sendInvitationEmail(job.data.invitationId, job.id),
  "email.ownership-transferred": (job) => sendOwnershipTransferredEmail(job.data, job.id),
  "email.domain-code": (job) => sendDomainCodeEmail(job.data.verificationId, job.id),
  "email.join-request": (job) => sendJoinRequestEmail(job.data.joinRequestId, job.id),
  "email.join-request-answered": (job) => sendJoinRequestAnsweredEmail(job.data.joinRequestId, job.id),
  "jobs.expire": () => expireJobs(),
};
