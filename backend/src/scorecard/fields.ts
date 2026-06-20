/**
 * Maps human-readable evidence labels to College Scorecard API field paths.
 * These paths are sent in the `fields` query parameter and used to extract
 * values from each result object returned by the API.
 */
export const SCORECARD_FIELDS = {
  netPrice: "latest.cost.avg_net_price.public",
  gradRate: "latest.completion.completion_rate_4yr_150nt",
  admissionRate: "latest.admissions.admission_rate.overall",
  medianEarnings: "latest.earnings.10_yrs_after_entry.median",
  schoolName: "school.name",
} as const;

/**
 * Numeric evidence fields required for a complete decision record.
 * Each entry must be a key of {@link SCORECARD_FIELDS}.
 */
export const REQUIRED_FIELDS = [
  "netPrice",
  "gradRate",
  "admissionRate",
  "medianEarnings",
] as const;

/** Builds the public College Scorecard deep link for a given school id. */
export const schoolUrl = (id: string): string =>
  `https://collegescorecard.ed.gov/school/?${id}`;
