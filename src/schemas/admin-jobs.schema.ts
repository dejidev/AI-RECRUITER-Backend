import { z } from "zod";
import { ACCOUNT_KINDS } from "./accounts.schema.js";
import { id } from "./common.schema.js";
import { jobBody } from "./jobs.schema.js";
import { questionBody } from "./questions.schema.js";

/*
 * Jobs as staff see them: the review queue, and one job with what the poster doesn't see.
 */

export const REVIEW_REASONS = ["unverified", "individual", "domestic", "flagged"] as const;

const reasons = z.array(z.enum(REVIEW_REASONS)).meta({
  description:
    "Why the job needs a look: the account is `unverified`, is an `individual`, the job is `domestic` work, or the scam check `flagged` it. Worked out from the account and job as they are now.",
});
const flaggedPhrases = z.array(z.string()).meta({ description: "What the scam check matched the last time it ran. Never shown to the poster." });

export const jobPosterBody = z
  .strictObject({
    id,
    name: z.string(),
    kind: z.enum(ACCOUNT_KINDS),
    verification: z.enum(["unverified", "domain", "admin"]),
    status: z.enum(["active", "suspended", "blocked", "closed"]),
  })
  .meta({ id: "JobPoster" });

export const adminJobParams = z.object({ jobId: id });

export const reviewQueueQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50).meta({ description: "How many to return, oldest first: 1 to 100, 50 unless sent." }),
});

export const reviewQueueItemBody = z
  .strictObject({
    id,
    title: z.string(),
    account: jobPosterBody,
    lead: z.strictObject({ memberId: id, name: z.string() }),
    category: z.strictObject({ id: z.string(), name: z.string() }).nullable(),
    submittedAt: z.iso.datetime().meta({ description: "When it went to review." }),
    flaggedPhrases,
    reasons,
  })
  .meta({ id: "ReviewQueueItem" });

export const reviewQueueBody = z
  .strictObject({
    data: z.array(reviewQueueItemBody).meta({ description: "Oldest first." }),
    total: z.int().meta({ description: "How many jobs are waiting in all." }),
  })
  .meta({ id: "ReviewQueue" });

export const adminJobBody = jobBody
  .extend({
    account: jobPosterBody,
    submittedAt: z.iso.datetime().nullable().meta({ description: "When it went to review; `null` unless it's waiting." }),
    flaggedPhrases,
    reasons,
    questions: z.array(questionBody).meta({ description: "Its screening questions, in order." }),
  })
  .meta({ id: "AdminJob", description: "A job as staff see it: the poster's view (`canEdit` is always `false`), and more." });
