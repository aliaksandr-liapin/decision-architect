import { SCORECARD_FIELDS } from "./fields.js";

const DEFAULT_BASE_URL =
  "https://api.data.gov/ed/collegescorecard/v1/schools";

/** Evidence value union, matching the domain's EvidenceItem value type. */
type ScorecardValue = number | string | null;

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
 * Missing fields are returned as `null` (never throws on data gaps). A non-OK
 * HTTP response throws an error naming the school id and status code.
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

  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(
      `Scorecard lookup failed for ${schoolId}: HTTP ${res.status}`,
    );
  }

  const body = (await res.json()) as { results?: unknown[] };
  const result = (body.results?.[0] ?? null) as Record<string, unknown> | null;
  const source = result ?? {};

  const fields = {} as Record<keyof typeof SCORECARD_FIELDS, ScorecardValue>;
  for (const label of Object.keys(SCORECARD_FIELDS) as Array<
    keyof typeof SCORECARD_FIELDS
  >) {
    const path = SCORECARD_FIELDS[label];
    const value = source[path];
    fields[label] =
      value === undefined ? null : (value as ScorecardValue);
  }

  return { schoolId, fields, raw: result };
}
