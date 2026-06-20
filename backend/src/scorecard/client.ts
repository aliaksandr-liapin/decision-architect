import { SCORECARD_FIELDS } from "./fields.js";

const DEFAULT_BASE_URL =
  "https://api.data.gov/ed/collegescorecard/v1/schools";

/** Evidence value union, matching the domain's EvidenceItem value type. */
type ScorecardValue = number | string | null;

/**
 * String sentinels the live College Scorecard API returns for
 * suppressed/unavailable values. These are NOT real evidence and must be
 * treated as data gaps (`null`) so a missing datum never masquerades as a fact.
 */
const NULL_SENTINELS = new Set(["NULL", "PrivacySuppressed", ""]);

/** Coerces string null-sentinels to `null`; passes through real values. */
const normalizeValue = (value: unknown): ScorecardValue => {
  if (value === undefined || value === null) return null;
  if (typeof value === "string" && NULL_SENTINELS.has(value)) return null;
  return value as ScorecardValue;
};

export interface ScorecardLookupOptions {
  apiKey: string;
  baseUrl?: string;
}

export interface ScorecardLookupResult {
  schoolId: string;
  fields: Record<keyof typeof SCORECARD_FIELDS, ScorecardValue>;
  raw: unknown;
}

/**
 * Looks up a single school in the U.S. Dept. of Education College Scorecard API
 * and maps the requested field paths to human-readable evidence labels.
 *
 * Missing fields — including the API's string null-sentinels (`"NULL"`,
 * `"PrivacySuppressed"`, `""`) — are returned as `null` (never throws on data
 * gaps). Any failure (non-OK HTTP status, network error, or malformed JSON)
 * throws an error labeled with the school id and the underlying cause.
 */
export async function scorecardLookup(
  schoolId: string,
  opts: ScorecardLookupOptions,
): Promise<ScorecardLookupResult> {
  const baseUrl = opts.baseUrl ?? DEFAULT_BASE_URL;
  const fieldPaths = Object.values(SCORECARD_FIELDS).join(",");

  const params = new URLSearchParams({
    id: schoolId,
    fields: fieldPaths,
    api_key: opts.apiKey,
  });
  const url = `${baseUrl}?${params.toString()}`;

  let result: Record<string, unknown> | null;
  try {
    const res = await fetch(url);
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const body = (await res.json()) as { results?: unknown[] };
    result = (body.results?.[0] ?? null) as Record<string, unknown> | null;
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause);
    throw new Error(`Scorecard lookup failed for ${schoolId}: ${message}`);
  }

  const source = result ?? {};
  const fields = {} as Record<keyof typeof SCORECARD_FIELDS, ScorecardValue>;
  for (const label of Object.keys(SCORECARD_FIELDS) as Array<
    keyof typeof SCORECARD_FIELDS
  >) {
    const path = SCORECARD_FIELDS[label];
    fields[label] = normalizeValue(source[path]);
  }

  return { schoolId, fields, raw: result };
}
