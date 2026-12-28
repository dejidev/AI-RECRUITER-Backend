import * as Sentry from "@sentry/node";
import type { Event, NodeOptions } from "@sentry/node";
import { env } from "../env.js";

/**
 * What Sentry may collect. Sentry 11 collects a lot by default: headers, cookies, request
 * bodies, query strings, user details, local variables in stack frames, database values,
 * job data and AI prompts. All of that can hold passwords, tokens, resumes or other personal
 * data, so it is all turned off. Reports carry the error, its stack, the method and path, and
 * the request id: the same rule as the logs.
 */
export const DATA_COLLECTION = {
  userInfo: false,
  cookies: false,
  httpHeaders: false,
  httpBodies: [],
  urlQueryParams: false,
  graphQL: { document: false, variables: false },
  genAI: { inputs: false, outputs: false },
  mcp: { inputs: false, outputs: false },
  databaseQueryData: false,
  queues: false,
  stackFrameVariables: false,
} satisfies NodeOptions["dataCollection"];

/**
 * Turns Sentry on if SENTRY_DSN is set; otherwise nothing is sent and every report is a
 * no-op. Safe to call twice. `npm start` and the worker call it first, through
 * `--import ./dist/instrument.js`, so Sentry can watch the app from the start.
 */
export function initSentry() {
  if (!env.SENTRY_DSN || Sentry.isInitialized()) return;
  Sentry.init({
    dsn: env.SENTRY_DSN,
    environment: env.SENTRY_ENVIRONMENT,
    tracesSampleRate: env.SENTRY_TRACES_SAMPLE_RATE,
    dataCollection: DATA_COLLECTION,
    // Sentry's own Express capture guesses the status from the error, so it would report a
    // validation error (which has none) as a crash. Our error handler knows the real status
    // and reports 5xx errors itself, with the request id.
    integrations: [Sentry.expressIntegration({ shouldHandleError: false })],
    beforeSend: scrubEvent,
    beforeSendTransaction: scrubEvent,
  });
}

/** Sends an unexpected error to Sentry, if it's on, with tags such as the request id. */
export function reportError(err: unknown, tags: Record<string, string>) {
  Sentry.captureException(err, { tags });
}

/** Sends what's still queued (up to 2 seconds), so errors from just before a stop arrive. */
export async function flushSentry() {
  await Sentry.close(2_000);
}

/**
 * The last guard before a report leaves: keeps only the request's method and path, drops
 * the user, and removes query strings from the trail of earlier requests (they can hold
 * tokens, and signed storage links hold their signature there).
 */
export function scrubEvent<T extends Event>(event: T): T {
  if (event.request) {
    const { url, method } = event.request;
    event.request = { ...(url ? { url: url.split("?")[0] } : {}), ...(method ? { method } : {}) };
  }
  delete event.user;
  for (const crumb of event.breadcrumbs ?? []) {
    if (typeof crumb.data?.url === "string") crumb.data.url = crumb.data.url.split("?")[0];
  }
  return event;
}
