/*
 * The scam check: phrases that ask job seekers for money, the commonest scam on job boards
 * ("pay a registration fee"). A match never rejects a job on its own; it sends the job to staff
 * for review, with what matched. Kept in code for now; staff edit the list from milestone 37.
 */

/** What a fee might be called. "Registration fee", "form fee", "training levy"... */
const FEE_FOR = [
  "registration",
  "application",
  "processing",
  "training",
  "interview",
  "medical",
  "screening",
  "form",
  "uniform",
  "orientation",
  "induction",
  "id card",
  "clearance",
  "documentation",
  "verification",
  "accreditation",
  "placement",
  "recruitment",
  "agency",
  "enrolment",
  "enrollment",
  "logistics",
  "commitment",
  "admin",
  "administrative",
  "starter pack",
].join("|");

const PATTERNS: RegExp[] = [
  new RegExp(`\\b(?:${FEE_FOR})\\s+(?:fees?|charges?|levy)\\b`, "g"),
  /\brefundable\s+(?:fees?|deposit|payment|sum)\b/g,
  /\b(?:pay|paying|payment of)\s+(?:a\s+|an\s+|the\s+)?(?:token|small fee|fee|deposit|sum)\b/g,
  /\b(?:send|transfer)\s+(?:money|funds|the sum|payment)\b/g,
  /\bbuy\s+(?:a\s+|the\s+)?(?:form|starter pack|kit)\b/g,
];

/** The phrases in these texts that ask for money, lowercased, each once, at most 20. */
export function scamPhrases(texts: (string | null | undefined)[]): string[] {
  const found = new Set<string>();
  for (const text of texts) {
    if (!text) continue;
    const plain = text.toLowerCase().replace(/\s+/g, " ");
    for (const pattern of PATTERNS) {
      for (const match of plain.matchAll(pattern)) found.add(match[0]);
    }
  }
  return [...found].slice(0, 20);
}
