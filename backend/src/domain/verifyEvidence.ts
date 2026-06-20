import type { DecisionRecord } from "./decisionRecord.js";

/**
 * Re-fetches a school's actual source values: given a schoolId, returns a map
 * of scorecardField -> the value the source actually reports
 * (number | string | null). This is the ground truth verification compares the
 * decision record's cited evidence against.
 */
export type SourceFetcher = (
  schoolId: string,
) => Promise<Record<string, number | string | null>>;

/** A cited evidence value that does not match what the source returned. */
export interface EvidenceMismatch {
  schoolId: string;
  scorecardField: string;
  cited: number | string | null;
  actual: number | string | null;
}

export interface VerificationResult {
  ok: boolean;
  mismatches: EvidenceMismatch[];
  /** How many evidence items were inspected. */
  checked: number;
}

/**
 * Compares a cited evidence value against the source's actual value.
 *
 * A match requires either strict equality, or — for two non-null values — that
 * their string forms are equal (tolerating e.g. `"112000"` vs `112000` across
 * the loose value union). A cited non-null value where the source has no value
 * (`null`/absent) is always a mismatch: the agent claimed a fact the source
 * does not have.
 */
function valuesMatch(
  cited: number | string | null,
  actual: number | string | null,
): boolean {
  if (cited === actual) return true;
  if (cited === null || actual === null) return false;
  return String(cited) === String(actual);
}

/**
 * Verifies every cited evidence value in a DecisionRecord against the values the
 * source actually returns — the guard against hallucinated facts.
 *
 * The source fetcher is called at most once per distinct evidence schoolId
 * (deduped), keyed off `evidence.source.schoolId` since that is the provenance
 * claim being verified. An absent source field is treated as `null`.
 *
 * Errors thrown by `fetchActual` propagate (fail-closed) and must NOT be
 * caught here and treated as a data gap: swallowing a fetch failure would let
 * unverified evidence pass, creating a false negative (a hallucination slips
 * through as "ok").
 */
export async function verifyEvidence(
  record: DecisionRecord,
  fetchActual: SourceFetcher,
): Promise<VerificationResult> {
  // Collect every evidence item, keyed by its provenance schoolId.
  const items = record.options.flatMap((option) => option.evidence);

  const schoolIds = [...new Set(items.map((item) => item.source.schoolId))];

  // One fetch per distinct schoolId (deduped).
  const actualBySchool = new Map<
    string,
    Record<string, number | string | null>
  >();
  await Promise.all(
    schoolIds.map(async (schoolId) => {
      actualBySchool.set(schoolId, await fetchActual(schoolId));
    }),
  );

  const mismatches: EvidenceMismatch[] = [];
  for (const item of items) {
    const { schoolId, scorecardField } = item.source;
    const actualFields = actualBySchool.get(schoolId) ?? {};
    // An absent field is a data gap, treated as null.
    const actual = actualFields[scorecardField] ?? null;
    const cited = item.value;

    if (!valuesMatch(cited, actual)) {
      mismatches.push({ schoolId, scorecardField, cited, actual });
    }
  }

  return { ok: mismatches.length === 0, mismatches, checked: items.length };
}
