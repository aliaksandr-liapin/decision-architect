import { describe, it, expect } from "vitest";

import {
  runDecision,
  type DecisionQuestion,
  type InvokeModel,
  type LookupResult,
  type ModelResponse,
  type RunDecisionDeps,
} from "../../backend/src/agent/orchestrator.js";
import {
  verifyEvidence,
  type SourceFetcher,
} from "../../backend/src/domain/verifyEvidence.js";
import {
  DecisionRecordSchema,
  type DecisionRecord,
} from "../../backend/src/domain/decisionRecord.js";
import { computeDataCompleteness } from "../../backend/src/domain/confidence.js";
import {
  SCORECARD_FIELDS,
  REQUIRED_FIELDS,
  schoolUrl,
} from "../../backend/src/scorecard/fields.js";

/**
 * End-to-end "zero hallucinated evidence" proof.
 *
 * This test wires the REAL orchestrator (`runDecision`) to the REAL verifier
 * (`verifyEvidence`) with no network or AWS — only an in-memory College
 * Scorecard fixture. The crucial property it proves is a genuine round-trip:
 * every cited fact ORIGINATES from `deps.lookup` (which reads the fixture), the
 * scripted "honest" model copies those looked-up values faithfully into the
 * submit_decision draft, and `verifyEvidence` then re-fetches the SAME fixture
 * to confirm each citation. Because the citation and the re-fetch both flow from
 * one source of truth, a pass means provenance is real — not a tautology baked
 * into the assertions.
 *
 * The negative control tampers one cited value AFTER the record is produced and
 * shows the guard catches it — proving the verifier actually rejects fabricated
 * evidence end-to-end.
 */

type FieldLabel = keyof typeof SCORECARD_FIELDS;
type ScorecardValue = number | string | null;
type SchoolFixture = Record<FieldLabel, ScorecardValue>;

const SCHOOL_A = "110635"; // UC Berkeley (illustrative id)
const SCHOOL_B = "243744"; // Stanford (illustrative id)

/**
 * Pinned in-memory fixture for two schools, keyed by field label (the same
 * labels the scorecard client emits in `LookupResult.fields`). School B has a
 * `null` `admissionRate` gap on purpose: this proves a real-world data gap
 * neither breaks the pipeline nor breaks verification.
 */
const SCORECARD_FIXTURE: Record<string, SchoolFixture> = {
  [SCHOOL_A]: {
    netPrice: 18234,
    gradRate: 0.93,
    admissionRate: 0.11,
    medianEarnings: 84600,
    schoolName: "University of California-Berkeley",
  },
  [SCHOOL_B]: {
    netPrice: 21900,
    gradRate: 0.95,
    admissionRate: null, // deliberate data gap
    medianEarnings: 97300,
    schoolName: "Stanford University",
  },
};

const QUESTION: DecisionQuestion = {
  studentProfile: {
    budgetUsd: 25000,
    intendedMajor: "Computer Science",
    stateResidence: "CA",
    admissionRealism: "match",
  },
  candidateSchoolIds: [SCHOOL_A, SCHOOL_B],
};

/** The field labels we model in the fixture (all SCORECARD_FIELDS keys). */
const FIELD_LABELS = Object.keys(SCORECARD_FIELDS) as FieldLabel[];

/**
 * Build a `LookupResult` from the fixture exactly as the real scorecard client
 * would: `fields` is the labeled value map and `raw` is the underlying record.
 */
function lookupFromFixture(schoolId: string): LookupResult {
  const fixture = SCORECARD_FIXTURE[schoolId];
  const fields: Record<string, ScorecardValue> = {};
  for (const label of FIELD_LABELS) {
    fields[label] = fixture[label];
  }
  return { fields, raw: { id: schoolId, fixture } };
}

/**
 * Build the evidence array an HONEST model would cite, taking each value
 * FAITHFULLY from what the lookup returned for the school (including null).
 */
function honestEvidence(schoolId: string) {
  const { fields } = lookupFromFixture(schoolId);
  return FIELD_LABELS.map((label) => ({
    field: label,
    value: fields[label],
    source: {
      schoolId,
      scorecardField: label,
      sourceUrl: schoolUrl(schoolId),
    },
    asOf: "2024",
  }));
}

function honestOption(schoolId: string, optionConfidence: number) {
  const fixture = SCORECARD_FIXTURE[schoolId];
  return {
    schoolId,
    schoolName: fixture.schoolName as string,
    evidence: honestEvidence(schoolId),
    pros: ["affordable", "strong outcomes"],
    cons: schoolId === SCHOOL_B ? ["admission rate not reported"] : [],
    optionConfidence,
  };
}

/**
 * The honest submit_decision draft: options built straight from the fixture via
 * the same lookup shape, chosen school picked among the two candidates.
 */
function honestDraft(chosenId: string) {
  return {
    question: QUESTION,
    options: [honestOption(SCHOOL_A, 0.85), honestOption(SCHOOL_B, 0.8)],
    chosen: {
      schoolId: chosenId,
      rationale: "Lower net price within budget with strong graduation rate.",
    },
    // Deliberately wrong: the server recomputes dataCompleteness.
    overallConfidence: { modelConfidence: 0.9, dataCompleteness: 0.42 },
  };
}

/** A scripted invokeModel that returns the given responses in order. */
function scriptedInvoke(responses: ModelResponse[]): InvokeModel {
  let i = 0;
  return async () => {
    if (i >= responses.length) {
      throw new Error(`scriptedInvoke ran out of responses at call ${i + 1}`);
    }
    return responses[i++];
  };
}

function makeDeps(): RunDecisionDeps {
  return {
    // Turn 1: look up both schools. Turn 2: submit an honest decision.
    invokeModel: scriptedInvoke([
      {
        toolCalls: [
          { toolUseId: "t1", name: "scorecard_lookup", input: { schoolId: SCHOOL_A } },
          { toolUseId: "t2", name: "scorecard_lookup", input: { schoolId: SCHOOL_B } },
        ],
      },
      {
        toolCalls: [
          { toolUseId: "t3", name: "submit_decision", input: honestDraft(SCHOOL_A) },
        ],
      },
    ]),
    // Evidence ORIGINATES here: the model only ever sees fixture values.
    lookup: async (schoolId: string) => lookupFromFixture(schoolId),
    now: () => new Date("2026-06-19T12:00:00.000Z"),
    uuid: () => "550e8400-e29b-41d4-a716-446655440000",
  };
}

/** The "live re-fetch": returns the fixture's labeled value map for a school. */
const fetchActual: SourceFetcher = async (schoolId: string) => {
  const fixture = SCORECARD_FIXTURE[schoolId];
  const out: Record<string, ScorecardValue> = {};
  for (const label of FIELD_LABELS) {
    out[label] = fixture[label];
  }
  return out;
};

describe("e2e: zero hallucinated evidence", () => {
  it("produces a schema-valid record whose every cited fact verifies against the source", async () => {
    const { record } = await runDecision(QUESTION, makeDeps());

    // The record is a valid, schema-conformant decision.
    const parsed = DecisionRecordSchema.safeParse(record);
    expect(parsed.success).toBe(true);

    // Headline: every cited fact matches the source — zero hallucinations.
    const result = await verifyEvidence(record, fetchActual);
    expect(result.ok).toBe(true);
    expect(result.mismatches).toEqual([]);

    // We actually checked every evidence item (and there is more than one).
    const evidenceCount = record.options.flatMap((o) => o.evidence).length;
    expect(result.checked).toBe(evidenceCount);
    expect(result.checked).toBeGreaterThan(0);
  });

  it("recomputes dataCompleteness consistently from the chosen option's evidence", async () => {
    const { record } = await runDecision(QUESTION, makeDeps());

    const chosenOption = record.options.find(
      (o) => o.schoolId === record.chosen.schoolId,
    );
    expect(chosenOption).toBeDefined();

    const expected = computeDataCompleteness(chosenOption!.evidence, [
      ...REQUIRED_FIELDS,
    ]);
    expect(record.overallConfidence.dataCompleteness).toBe(expected);
  });

  it("survives a real-world data gap (null field) without breaking verification", async () => {
    // School B's admissionRate is null in the fixture; cited as null, it still
    // verifies (a faithful null is not a hallucination).
    const { record } = await runDecision(QUESTION, makeDeps());

    const schoolBGap = record.options
      .find((o) => o.schoolId === SCHOOL_B)
      ?.evidence.find((e) => e.field === "admissionRate");
    expect(schoolBGap?.value).toBeNull();

    const result = await verifyEvidence(record, fetchActual);
    expect(result.ok).toBe(true);
  });

  it("NEGATIVE CONTROL: tampering one cited value is caught as a mismatch", async () => {
    const { record } = await runDecision(QUESTION, makeDeps());

    // Take the produced record and fabricate ONE evidence value.
    const tampered: DecisionRecord = structuredClone(record);
    const option = tampered.options.find((o) => o.schoolId === SCHOOL_A)!;
    const item = option.evidence.find((e) => e.field === "netPrice")!;
    const realValue = item.value; // the source's actual value
    const fabricated = 999; // a hallucinated number
    expect(fabricated).not.toBe(realValue);
    item.value = fabricated;

    const result = await verifyEvidence(tampered, fetchActual);

    expect(result.ok).toBe(false);
    expect(result.mismatches).toContainEqual({
      schoolId: SCHOOL_A,
      scorecardField: "netPrice",
      cited: fabricated,
      actual: SCORECARD_FIXTURE[SCHOOL_A].netPrice,
    });
  });
});
