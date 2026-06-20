import { describe, it, expect, vi } from "vitest";
import type { DecisionRecord, EvidenceItem } from "./decisionRecord.js";
import {
  verifyEvidence,
  type SourceFetcher,
} from "./verifyEvidence.js";

/** Builds a single evidence item, defaulting the source to schoolId. */
function evidence(
  schoolId: string,
  scorecardField: string,
  value: number | string | null,
): EvidenceItem {
  return {
    field: scorecardField,
    value,
    source: {
      schoolId,
      scorecardField,
      sourceUrl: `https://collegescorecard.ed.gov/school/?${schoolId}`,
    },
    asOf: "2024",
  };
}

/**
 * Builds a minimal DecisionRecord carrying only the fields verifyEvidence
 * reads (options[].evidence). The rest is filler to satisfy the type.
 */
function recordWithEvidence(
  options: Array<{ schoolId: string; evidence: EvidenceItem[] }>,
): DecisionRecord {
  return {
    decisionId: "550e8400-e29b-41d4-a716-446655440000",
    timestamp: "2024-06-19T12:00:00.000Z",
    question: {
      studentProfile: {
        budgetUsd: 25000,
        intendedMajor: "Computer Science",
        stateResidence: "CA",
        admissionRealism: "match",
      },
      candidateSchoolIds: options.map((o) => o.schoolId),
    },
    options: options.map((o) => ({
      schoolId: o.schoolId,
      schoolName: `School ${o.schoolId}`,
      evidence: o.evidence,
      pros: [],
      cons: [],
      optionConfidence: 0.5,
    })),
    chosen: { schoolId: options[0]!.schoolId, rationale: "test" },
    overallConfidence: { modelConfidence: 0.8, dataCompleteness: 0.8 },
    evidenceSnapshotKey: "snapshots/test.json",
  };
}

describe("verifyEvidence", () => {
  it("passes when every cited value matches the source", async () => {
    const record = recordWithEvidence([
      { schoolId: "s1", evidence: [evidence("s1", "f1", 100)] },
    ]);
    const fetchActual: SourceFetcher = async () => ({ f1: 100 });

    const result = await verifyEvidence(record, fetchActual);

    expect(result.ok).toBe(true);
    expect(result.checked).toBe(1);
    expect(result.mismatches).toEqual([]);
  });

  it("flags a mismatch when a cited value is hallucinated", async () => {
    const record = recordWithEvidence([
      { schoolId: "s1", evidence: [evidence("s1", "f1", 999)] },
    ]);
    const fetchActual: SourceFetcher = async () => ({ f1: 100 });

    const result = await verifyEvidence(record, fetchActual);

    expect(result.ok).toBe(false);
    expect(result.checked).toBe(1);
    expect(result.mismatches).toHaveLength(1);
    expect(result.mismatches[0]).toEqual({
      schoolId: "s1",
      scorecardField: "f1",
      cited: 999,
      actual: 100,
    });
  });

  it("treats null cited matching null actual as a match", async () => {
    const record = recordWithEvidence([
      { schoolId: "s1", evidence: [evidence("s1", "f1", null)] },
    ]);
    const fetchActual: SourceFetcher = async () => ({ f1: null });

    const result = await verifyEvidence(record, fetchActual);

    expect(result.ok).toBe(true);
    expect(result.mismatches).toEqual([]);
  });

  it("treats null cited matching an absent actual field as a match", async () => {
    const record = recordWithEvidence([
      { schoolId: "s1", evidence: [evidence("s1", "f1", null)] },
    ]);
    const fetchActual: SourceFetcher = async () => ({}); // f1 absent

    const result = await verifyEvidence(record, fetchActual);

    expect(result.ok).toBe(true);
    expect(result.mismatches).toEqual([]);
  });

  it("flags a mismatch when cited is non-null but the source has no value", async () => {
    const record = recordWithEvidence([
      { schoolId: "s1", evidence: [evidence("s1", "f1", 100)] },
    ]);
    const fetchActual: SourceFetcher = async () => ({}); // f1 absent

    const result = await verifyEvidence(record, fetchActual);

    expect(result.ok).toBe(false);
    expect(result.mismatches[0]).toEqual({
      schoolId: "s1",
      scorecardField: "f1",
      cited: 100,
      actual: null,
    });
  });

  it("treats a stringified number as matching the numeric actual", async () => {
    const record = recordWithEvidence([
      { schoolId: "s1", evidence: [evidence("s1", "f1", "112000")] },
    ]);
    const fetchActual: SourceFetcher = async () => ({ f1: 112000 });

    const result = await verifyEvidence(record, fetchActual);

    expect(result.ok).toBe(true);
    expect(result.mismatches).toEqual([]);
  });

  it("calls fetchActual exactly once for two evidence items of the same school", async () => {
    const record = recordWithEvidence([
      {
        schoolId: "s1",
        evidence: [evidence("s1", "f1", 100), evidence("s1", "f2", "yes")],
      },
    ]);
    const fetchActual = vi.fn<SourceFetcher>(async () => ({
      f1: 100,
      f2: "yes",
    }));

    const result = await verifyEvidence(record, fetchActual);

    expect(fetchActual).toHaveBeenCalledTimes(1);
    expect(fetchActual).toHaveBeenCalledWith("s1");
    expect(result.ok).toBe(true);
    expect(result.checked).toBe(2);
  });

  it("calls fetchActual once per distinct schoolId", async () => {
    const record = recordWithEvidence([
      { schoolId: "s1", evidence: [evidence("s1", "f1", 100)] },
      { schoolId: "s2", evidence: [evidence("s2", "f1", 200)] },
    ]);
    const fetchActual = vi.fn<SourceFetcher>(async (schoolId) =>
      schoolId === "s1" ? { f1: 100 } : { f1: 200 },
    );

    const result = await verifyEvidence(record, fetchActual);

    expect(fetchActual).toHaveBeenCalledTimes(2);
    expect(fetchActual).toHaveBeenCalledWith("s1");
    expect(fetchActual).toHaveBeenCalledWith("s2");
    expect(result.ok).toBe(true);
    expect(result.checked).toBe(2);
  });

  // Regression guards for the false-negative path: a `?? null` (or any
  // falsy-coercion) mistake applied to the *cited* value would turn a
  // legitimate `0`/`""` into `null`, silently masking a hallucination.
  // These lock in that only the *actual* value is null-coalesced.

  it("treats cited 0 matching actual 0 as a match (legitimate zero not coerced to null)", async () => {
    const record = recordWithEvidence([
      { schoolId: "s1", evidence: [evidence("s1", "f1", 0)] },
    ]);
    const fetchActual: SourceFetcher = async () => ({ f1: 0 });

    const result = await verifyEvidence(record, fetchActual);

    expect(result.ok).toBe(true);
    expect(result.mismatches).toEqual([]);
  });

  it("flags a mismatch when cited 0 is claimed against an absent source (zero is not a free pass)", async () => {
    const record = recordWithEvidence([
      { schoolId: "s1", evidence: [evidence("s1", "f1", 0)] },
    ]);
    const fetchActual: SourceFetcher = async () => ({}); // f1 absent

    const result = await verifyEvidence(record, fetchActual);

    expect(result.ok).toBe(false);
    expect(result.mismatches).toHaveLength(1);
    expect(result.mismatches[0]).toEqual({
      schoolId: "s1",
      scorecardField: "f1",
      cited: 0,
      actual: null,
    });
  });

  it("treats cited empty string matching actual empty string as a match", async () => {
    const record = recordWithEvidence([
      { schoolId: "s1", evidence: [evidence("s1", "f1", "")] },
    ]);
    const fetchActual: SourceFetcher = async () => ({ f1: "" });

    const result = await verifyEvidence(record, fetchActual);

    expect(result.ok).toBe(true);
    expect(result.mismatches).toEqual([]);
  });

  it("flags a mismatch when cited empty string is claimed against an absent source", async () => {
    const record = recordWithEvidence([
      { schoolId: "s1", evidence: [evidence("s1", "f1", "")] },
    ]);
    const fetchActual: SourceFetcher = async () => ({}); // f1 absent

    const result = await verifyEvidence(record, fetchActual);

    expect(result.ok).toBe(false);
    expect(result.mismatches).toHaveLength(1);
    expect(result.mismatches[0]).toEqual({
      schoolId: "s1",
      scorecardField: "f1",
      cited: "",
      actual: null,
    });
  });

  it("keys the source fetch off evidence.source.schoolId, not the option id", async () => {
    // The option lives under one id, but its evidence claims provenance from a
    // *different* school. Verification must fetch the cited source, otherwise it
    // would compare against the wrong school's data — a provenance bug.
    const optionId = "option-school";
    const sourceSchoolId = "source-school";
    const record = recordWithEvidence([
      {
        schoolId: optionId,
        evidence: [evidence(sourceSchoolId, "f1", 100)],
      },
    ]);
    const fetchActual = vi.fn<SourceFetcher>(async () => ({ f1: 100 }));

    const result = await verifyEvidence(record, fetchActual);

    expect(fetchActual).toHaveBeenCalledTimes(1);
    expect(fetchActual).toHaveBeenCalledWith(sourceSchoolId);
    expect(fetchActual).not.toHaveBeenCalledWith(optionId);
    expect(result.ok).toBe(true);
    expect(result.mismatches).toEqual([]);
    expect(result.mismatches).not.toContainEqual(
      expect.objectContaining({ schoolId: optionId }),
    );
  });
});
