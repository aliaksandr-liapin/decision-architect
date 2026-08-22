import { describe, it, expect } from "vitest";

import {
  runDecision,
  type ConversationMessage,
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
 * orchestrator transports those values into the conversation as a tool-result
 * payload, and the scripted "honest" model builds its submit_decision draft by
 * READING THOSE RECEIVED tool-result values back out of the conversation
 * `messages` — not by re-deriving them from the fixture. `verifyEvidence` then
 * re-fetches the SAME fixture to confirm each citation. Because the model cites
 * exactly what the orchestrator fed it, the test exercises the full transport
 * path (fixture → deps.lookup → orchestrator → tool-result content → model
 * reads it → cites it → verifier re-checks): a serialization bug in how the
 * orchestrator packs `result.fields` into tool-result content would surface as a
 * verification failure, not hide behind a second fixture read.
 *
 * Negative controls:
 *  - An IN-FLIGHT dishonest model fabricates a value THROUGH the real loop and
 *    the verifier catches it — proving the live pipeline rejects a hallucinating
 *    model, not just post-hoc edits.
 *  - A POST-HOC tamper edits one cited value after the record is produced and
 *    shows the guard still catches it.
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
 * The shape the orchestrator packs each lookup tool-result `content` into. This
 * MUST mirror what `runDecision` writes (`{ schoolId, fields }`) so the scripted
 * model parses it back exactly as the orchestrator serialized it.
 */
interface LookupToolResultContent {
  schoolId: string;
  fields: Record<string, ScorecardValue>;
}

/**
 * Reconstructs the per-school looked-up fields the orchestrator transported into
 * the conversation. Walks the conversation `messages` (exactly what the
 * orchestrator hands the model on the submit turn), reading the tool-result
 * payloads the orchestrator built from `deps.lookup` — NOT the fixture. A bug in
 * how the orchestrator serializes `result.fields` into tool-result content would
 * therefore change what this returns, and the citations built from it.
 */
function receivedFieldsFromConversation(
  messages: ConversationMessage[],
): Record<string, Record<string, ScorecardValue>> {
  const received: Record<string, Record<string, ScorecardValue>> = {};
  for (const message of messages) {
    for (const tr of message.toolResults ?? []) {
      const content = tr.content as Partial<LookupToolResultContent>;
      if (
        content &&
        typeof content.schoolId === "string" &&
        content.fields &&
        typeof content.fields === "object"
      ) {
        received[content.schoolId] = content.fields;
      }
    }
  }
  return received;
}

/**
 * Build the evidence array a model cites, taking each value FAITHFULLY from the
 * tool-result `fields` the orchestrator delivered for the school (including
 * null). The values come from the conversation, not a second fixture read.
 */
function evidenceFromReceived(
  schoolId: string,
  receivedFields: Record<string, ScorecardValue>,
) {
  return FIELD_LABELS.map((label) => ({
    field: label,
    value: receivedFields[label],
    source: {
      schoolId,
      scorecardField: label,
      sourceUrl: schoolUrl(schoolId),
    },
    asOf: "2024",
  }));
}

function optionFromReceived(
  schoolId: string,
  receivedFields: Record<string, ScorecardValue>,
  optionConfidence: number,
) {
  return {
    schoolId,
    schoolName: receivedFields.schoolName as string,
    evidence: evidenceFromReceived(schoolId, receivedFields),
    pros: ["affordable", "strong outcomes"],
    cons: schoolId === SCHOOL_B ? ["admission rate not reported"] : [],
    optionConfidence,
  };
}

/**
 * Builds the submit_decision draft from values RECEIVED in the conversation.
 * `mutate` lets a dishonest model fabricate a value before submitting.
 */
function buildDraftFromReceived(
  chosenId: string,
  received: Record<string, Record<string, ScorecardValue>>,
  mutate?: (draft: ReturnType<typeof draftShape>) => void,
) {
  const draft = draftShape(received);
  mutate?.(draft);
  draft.chosen.schoolId = chosenId;
  return draft;
}

function draftShape(received: Record<string, Record<string, ScorecardValue>>) {
  return {
    question: QUESTION,
    options: [
      optionFromReceived(SCHOOL_A, received[SCHOOL_A], 0.85),
      optionFromReceived(SCHOOL_B, received[SCHOOL_B], 0.8),
    ],
    chosen: {
      schoolId: SCHOOL_A,
      rationale: "Lower net price within budget with strong graduation rate.",
    },
    // Deliberately wrong: the server recomputes dataCompleteness.
    overallConfidence: { modelConfidence: 0.9, dataCompleteness: 0.42 },
  };
}

/**
 * A scripted, TRANSPORT-FAITHFUL model. Turn 1 (no tool results yet): request a
 * lookup of every candidate. Subsequent turn (tool results present): build the
 * submit_decision draft FROM the received tool-result values, optionally
 * mutating one value to model a dishonest/hallucinating agent.
 */
function scriptedModel(
  chosenId: string,
  mutate?: (draft: ReturnType<typeof draftShape>) => void,
): InvokeModel {
  return async (messages: ConversationMessage[]): Promise<ModelResponse> => {
    const received = receivedFieldsFromConversation(messages);

    // No tool results delivered yet -> first turn: gather evidence.
    if (Object.keys(received).length === 0) {
      return {
        toolCalls: [
          { toolUseId: "t1", name: "scorecard_lookup", input: { schoolId: SCHOOL_A } },
          { toolUseId: "t2", name: "scorecard_lookup", input: { schoolId: SCHOOL_B } },
        ],
      };
    }

    // Tool results are in the conversation -> submit, citing received values.
    return {
      toolCalls: [
        {
          toolUseId: "t3",
          name: "submit_decision",
          input: buildDraftFromReceived(chosenId, received, mutate),
        },
      ],
    };
  };
}

function makeDeps(
  invokeModel: InvokeModel = scriptedModel(SCHOOL_A),
): RunDecisionDeps {
  return {
    invokeModel,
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

  it("NEGATIVE CONTROL (in-flight): a dishonest model fabricating a value through the real loop is caught", async () => {
    // A dishonest model runs the REAL runDecision loop but, when building its
    // submit_decision draft from the received tool-result values, overwrites one
    // citation with a fabricated number that differs from the fixture.
    const fabricated = 12345;
    expect(fabricated).not.toBe(SCORECARD_FIXTURE[SCHOOL_A].netPrice);

    const dishonest = scriptedModel(SCHOOL_A, (draft) => {
      const option = draft.options.find((o) => o.schoolId === SCHOOL_A)!;
      const item = option.evidence.find((e) => e.field === "netPrice")!;
      item.value = fabricated;
    });

    const { record } = await runDecision(QUESTION, makeDeps(dishonest));

    // The fabricated value really made it into the produced record...
    const citedNetPrice = record.options
      .find((o) => o.schoolId === SCHOOL_A)
      ?.evidence.find((e) => e.field === "netPrice")?.value;
    expect(citedNetPrice).toBe(fabricated);

    // ...and the verifier, re-fetching the fixture, catches it in flight.
    const result = await verifyEvidence(record, fetchActual);
    expect(result.ok).toBe(false);
    expect(result.mismatches).toContainEqual({
      schoolId: SCHOOL_A,
      scorecardField: "netPrice",
      cited: fabricated,
      actual: SCORECARD_FIXTURE[SCHOOL_A].netPrice,
    });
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
