/*
 * Pipeline stages. Each has a name recruiters choose and a fixed type, which analytics and
 * what job seekers see are worked out from, so stages can be renamed freely.
 */

export const STAGE_TYPES = [
  "applied",
  "screening",
  "shortlisted",
  "assessment",
  "interview",
  "offer",
  "hired",
  "rejected",
  "withdrawn",
  "other",
] as const;

export type StageType = (typeof STAGE_TYPES)[number];

/** Where an application ends. Each comes once, as the last three stages. */
export const FINAL_STAGE_TYPES: readonly StageType[] = ["hired", "rejected", "withdrawn"];

export const MAX_STAGES = 20;

export interface PipelineStage {
  name: string;
  type: StageType;
}

/** The stages every job starts with until an account sets its own (docs/SCOPE.md). */
export const DEFAULT_STAGES: readonly PipelineStage[] = [
  { name: "Applied", type: "applied" },
  { name: "AI screened", type: "screening" },
  { name: "Shortlisted", type: "shortlisted" },
  { name: "Assessment", type: "assessment" },
  { name: "Interview", type: "interview" },
  { name: "Offer", type: "offer" },
  { name: "Hired", type: "hired" },
  { name: "Rejected", type: "rejected" },
  { name: "Withdrawn", type: "withdrawn" },
];
