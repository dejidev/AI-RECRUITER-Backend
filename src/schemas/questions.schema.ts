import { z } from "zod";
import { id } from "./common.schema.js";

/*
 * Screening questions applicants answer when they apply. A dealbreaker lists the answers that
 * pass; milestone 20 checks applicants' answers against it.
 */

export const QUESTION_TYPES = ["yes_no", "single_choice", "multiple_choice", "short_text"] as const;
export const MAX_QUESTIONS = 10;
export const MAX_OPTIONS = 10;
/** How long a short text answer can be. */
export const MAX_SHORT_TEXT = 500;

const CHOICE_TYPES = new Set<string>(["single_choice", "multiple_choice"]);
const option = z.string().trim().min(1, "is required").max(100, "must be 100 characters or fewer");

const questionFields = {
  prompt: z.string().trim().min(1, "is required").max(300, "must be 300 characters or fewer").meta({
    description: "What applicants are asked. Unique within the job, in any case.",
  }),
  type: z.enum(QUESTION_TYPES).meta({
    description: `\`yes_no\`; \`single_choice\` (one of the options); \`multiple_choice\` (any number of them); \`short_text\` (up to ${MAX_SHORT_TEXT} characters). Never changes.`,
  }),
  required: z.boolean().meta({ description: "Whether applicants must answer." }),
  options: z.array(option).meta({ description: `For the two choice types, ${2} to ${MAX_OPTIONS}, unique in any case; empty for the others.` }),
  acceptedAnswers: z.array(option).meta({
    description:
      "A dealbreaker: the answers that pass. Empty when there's none. Only on required questions, and never on short text. For `yes_no`, `[\"yes\"]` or `[\"no\"]`; for the choice types, some of the options but not all (a `multiple_choice` applicant passes by picking at least one).",
  }),
};

export const questionBody = z.strictObject({ id, ...questionFields }).meta({ id: "ScreeningQuestion" });

export const questionListBody = z
  .strictObject({ data: z.array(questionBody).meta({ description: "In the order applicants see them." }) })
  .meta({ id: "ScreeningQuestionList" });

const questionInput = z
  .strictObject({
    id: id.optional().meta({ description: "To keep one of the job's questions (and the answers it gets later). Leave out for a new question." }),
    prompt: questionFields.prompt,
    type: questionFields.type,
    required: questionFields.required.default(true).meta({ description: "Whether applicants must answer. `true` unless sent." }),
    options: questionFields.options.max(MAX_OPTIONS, `must have at most ${MAX_OPTIONS} options`).default([]),
    acceptedAnswers: questionFields.acceptedAnswers.max(MAX_OPTIONS).default([]),
  })
  .superRefine((q, ctx) => {
    const issue = (path: (string | number)[], message: string) => ctx.addIssue({ code: "custom", path, message });
    const choice = CHOICE_TYPES.has(q.type);
    if (choice && q.options.length < 2) issue(["options"], "must have at least 2 options");
    if (!choice && q.options.length > 0) issue(["options"], "only choice questions have options");
    const seen = new Set<string>();
    q.options.forEach((o, i) => {
      if (seen.has(o.toLowerCase())) issue(["options", i], "is already an option");
      seen.add(o.toLowerCase());
    });

    if (q.acceptedAnswers.length === 0) return;
    if (!q.required) issue(["required"], "must be true for a question with accepted answers (a dealbreaker)");
    if (new Set(q.acceptedAnswers).size !== q.acceptedAnswers.length) issue(["acceptedAnswers"], "must not repeat an answer");
    if (q.type === "short_text") issue(["acceptedAnswers"], "short text answers can't be dealbreakers");
    if (q.type === "yes_no") {
      if (q.acceptedAnswers.length > 1) issue(["acceptedAnswers"], "must be [\"yes\"] or [\"no\"]");
      q.acceptedAnswers.forEach((a, i) => {
        if (a !== "yes" && a !== "no") issue(["acceptedAnswers", i], "must be \"yes\" or \"no\"");
      });
    }
    if (choice) {
      q.acceptedAnswers.forEach((a, i) => {
        if (!q.options.includes(a)) issue(["acceptedAnswers", i], "must be one of the options");
      });
      if (q.acceptedAnswers.length >= q.options.length) issue(["acceptedAnswers"], "must leave out at least one option");
    }
  });
export type QuestionInput = z.infer<typeof questionInput>;

export const setQuestionsBody = z
  .strictObject({
    questions: z
      .array(questionInput)
      .max(MAX_QUESTIONS, `must have at most ${MAX_QUESTIONS} questions`)
      .superRefine((questions, ctx) => {
        const prompts = new Set<string>();
        const ids = new Set<string>();
        questions.forEach((q, i) => {
          const key = q.prompt.toLowerCase();
          if (prompts.has(key)) ctx.addIssue({ code: "custom", path: [i, "prompt"], message: "is asked by another question" });
          prompts.add(key);
          if (q.id !== undefined && ids.has(q.id)) ctx.addIssue({ code: "custom", path: [i, "id"], message: "is sent twice" });
          if (q.id !== undefined) ids.add(q.id);
        });
      })
      .meta({ description: `Every question the job should have, in order; at most ${MAX_QUESTIONS}. \`[]\` removes them all.` }),
  })
  .meta({
    id: "SetScreeningQuestions",
    description: "Replaces the job's questions. Questions sent with an `id` keep it; the job's other questions are deleted.",
  });
