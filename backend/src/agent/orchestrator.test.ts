import { describe, it, expect, vi } from "vitest";
import {
  runDecision,
  type DecisionQuestion,
  type InvokeModel,
  type LookupResult,
  type ModelResponse,
  type RunDecisionDeps,
} from "./orchestrator.js";
import { DecisionRecordSchema } from "../domain/decisionRecord.js";
import { schoolUrl } from "../scorecard/fields.js";

const QUESTION: DecisionQuestion = {
  studentProfile: {
    budgetUsd: 25000,
    intendedMajor: "Computer Science",
    stateResidence: "CA",
    admissionRealism: "match",
  },
  candidateSchoolIds: ["110635", "243744"],
};

// A complete set of fields for one school (all REQUIRED_FIELDS present).
const fullFields = (
  netPrice: number,
): Record<string, number | string | null> => ({
  netPrice,
  gradRate: 0.9,
  admissionRate: 0.15,
  medianEarnings: 80000,
  schoolName: "Test U",
});

/** Build the evidence array a model would cite for a school's full fields. */
function evidenceFor(schoolId: string, netPrice: number) {
  const fields = fullFields(netPrice);
  return Object.entries(fields).map(([field, value]) => ({
    field,
    value,
    source: {
      schoolId,
      scorecardField: field,
      sourceUrl: schoolUrl(schoolId),
    },
    asOf: "2024",
  }));
}

function optionFor(schoolId: string, netPrice: number) {
  return {
    schoolId,
    schoolName: "Test U",
    evidence: evidenceFor(schoolId, netPrice),
    pros: ["affordable"],
    cons: [],
    optionConfidence: 0.8,
  };
}

/** A valid submit_decision draft (no server-set fields). */
function validDraft(chosenId: string, modelConfidence = 0.9) {
  return {
    question: QUESTION,
    options: [optionFor("110635", 18000), optionFor("243744", 22000)],
    chosen: { schoolId: chosenId, rationale: "best fit within budget" },
    // Deliberately WRONG dataCompleteness to prove the server overwrites it.
    overallConfidence: { modelConfidence, dataCompleteness: 0.123 },
  };
}

function lookupCall(toolUseId: string, schoolId: string): ModelResponse {
  return {
    toolCalls: [
      { toolUseId, name: "scorecard_lookup", input: { schoolId } },
    ],
  };
}

function submitCall(toolUseId: string, input: unknown): ModelResponse {
  return {
    toolCalls: [{ toolUseId, name: "submit_decision", input }],
  };
}

/** A scripted invokeModel that returns the given responses in order. */
function scriptedInvoke(responses: ModelResponse[]): InvokeModel {
  let i = 0;
  return vi.fn(async () => {
    if (i >= responses.length) {
      throw new Error(`scriptedInvoke ran out of responses at call ${i + 1}`);
    }
    return responses[i++];
  });
}

function makeDeps(overrides: Partial<RunDecisionDeps> = {}): RunDecisionDeps {
  return {
    invokeModel: scriptedInvoke([]),
    lookup: vi.fn(
      async (schoolId: string): Promise<LookupResult> => ({
        fields: fullFields(schoolId === "110635" ? 18000 : 22000),
        raw: { id: schoolId, results: [{ raw: true }] },
      }),
    ),
    now: () => new Date("2024-06-19T12:00:00.000Z"),
    uuid: () => "550e8400-e29b-41d4-a716-446655440000",
    ...overrides,
  };
}

describe("runDecision — happy path", () => {
  it("gathers evidence then returns a schema-valid record with server-set fields", async () => {
    const invokeModel = scriptedInvoke([
      // First turn: model looks up both candidate schools.
      {
        toolCalls: [
          { toolUseId: "t1", name: "scorecard_lookup", input: { schoolId: "110635" } },
          { toolUseId: "t2", name: "scorecard_lookup", input: { schoolId: "243744" } },
        ],
      },
      // Second turn: model submits a valid draft.
      submitCall("t3", validDraft("110635")),
    ]);
    const deps = makeDeps({ invokeModel });

    const { record, rawById } = await runDecision(QUESTION, deps);

    expect(DecisionRecordSchema.safeParse(record).success).toBe(true);
    // chosen is one of the options
    expect(record.options.map((o) => o.schoolId)).toContain(
      record.chosen.schoolId,
    );
    // server-set fields come from deps
    expect(record.decisionId).toBe("550e8400-e29b-41d4-a716-446655440000");
    expect(record.timestamp).toBe("2024-06-19T12:00:00.000Z");
    // rawById has both schools
    expect(Object.keys(rawById).sort()).toEqual(["110635", "243744"]);
  });

  it("OVERWRITES the model's dataCompleteness with the recomputed value", async () => {
    const invokeModel = scriptedInvoke([
      lookupCall("t1", "110635"),
      submitCall("t2", validDraft("110635")),
    ]);
    const { record } = await runDecision(QUESTION, makeDeps({ invokeModel }));

    // Model sent 0.123; chosen option has all 4 required fields => 1.0.
    expect(record.overallConfidence.dataCompleteness).toBe(1);
    expect(record.overallConfidence.modelConfidence).toBe(0.9);
  });

  it("recomputes dataCompleteness from the CHOSEN option's evidence (partial gaps)", async () => {
    // Chosen option has only 2 of 4 required fields present (others null).
    const partialOption = {
      schoolId: "110635",
      schoolName: "Partial U",
      evidence: [
        {
          field: "netPrice",
          value: 18000,
          source: { schoolId: "110635", scorecardField: "netPrice", sourceUrl: schoolUrl("110635") },
          asOf: "2024",
        },
        {
          field: "gradRate",
          value: 0.9,
          source: { schoolId: "110635", scorecardField: "gradRate", sourceUrl: schoolUrl("110635") },
          asOf: "2024",
        },
        {
          field: "admissionRate",
          value: null,
          source: { schoolId: "110635", scorecardField: "admissionRate", sourceUrl: schoolUrl("110635") },
          asOf: "2024",
        },
      ],
      pros: [],
      cons: [],
      optionConfidence: 0.5,
    };
    const draft = {
      question: QUESTION,
      options: [partialOption, optionFor("243744", 22000)],
      chosen: { schoolId: "110635", rationale: "incomplete but chosen" },
      overallConfidence: { modelConfidence: 0.7, dataCompleteness: 0.99 },
    };
    const invokeModel = scriptedInvoke([
      lookupCall("t1", "110635"),
      submitCall("t2", draft),
    ]);
    const { record } = await runDecision(QUESTION, makeDeps({ invokeModel }));
    // 2 of 4 required fields present => 0.5.
    expect(record.overallConfidence.dataCompleteness).toBe(0.5);
  });
});

describe("runDecision — lookups", () => {
  it("calls lookup once per requested schoolId", async () => {
    const invokeModel = scriptedInvoke([
      {
        toolCalls: [
          { toolUseId: "t1", name: "scorecard_lookup", input: { schoolId: "110635" } },
          { toolUseId: "t2", name: "scorecard_lookup", input: { schoolId: "243744" } },
        ],
      },
      submitCall("t3", validDraft("110635")),
    ]);
    const lookup = vi.fn(
      async (schoolId: string): Promise<LookupResult> => ({
        fields: fullFields(18000),
        raw: { schoolId },
      }),
    );
    await runDecision(QUESTION, makeDeps({ invokeModel, lookup }));

    expect(lookup).toHaveBeenCalledTimes(2);
    expect(lookup).toHaveBeenCalledWith("110635");
    expect(lookup).toHaveBeenCalledWith("243744");
  });
});

describe("runDecision — retry path", () => {
  it("retries once when the first submit is invalid, then returns the valid record", async () => {
    // First submit: chosen.schoolId not in options (invalid invariant).
    const invalid = validDraft("999999");
    const valid = validDraft("110635");
    const invokeModel = scriptedInvoke([
      lookupCall("t1", "110635"),
      submitCall("t2", invalid),
      submitCall("t3", valid),
    ]);
    const deps = makeDeps({ invokeModel });

    const { record } = await runDecision(QUESTION, deps);

    expect(record.chosen.schoolId).toBe("110635");
    expect(DecisionRecordSchema.safeParse(record).success).toBe(true);
    // 3 model calls: 1 lookup turn + 2 submit attempts.
    expect(invokeModel).toHaveBeenCalledTimes(3);
  });

  it("throws when submit_decision is invalid twice", async () => {
    const invokeModel = scriptedInvoke([
      lookupCall("t1", "110635"),
      submitCall("t2", validDraft("999999")),
      submitCall("t3", validDraft("888888")),
    ]);
    await expect(
      runDecision(QUESTION, makeDeps({ invokeModel })),
    ).rejects.toThrow(/invalid DecisionRecord/i);
    // 3 calls: lookup + 2 failed submit attempts (no 3rd attempt).
    expect(invokeModel).toHaveBeenCalledTimes(3);
  });
});

describe("runDecision — throw paths", () => {
  it("throws when a scorecard_lookup call lacks a string schoolId", async () => {
    const invokeModel = scriptedInvoke([
      {
        toolCalls: [
          { toolUseId: "t1", name: "scorecard_lookup", input: { foo: "bar" } },
        ],
      },
    ]);
    await expect(
      runDecision(QUESTION, makeDeps({ invokeModel })),
    ).rejects.toThrow(/without a string schoolId/i);
  });

  it("throws when a turn has no actionable tool calls", async () => {
    const invokeModel = scriptedInvoke([
      // Empty toolCalls AND an unknown tool name — neither is actionable.
      { toolCalls: [{ toolUseId: "t1", name: "totally_unknown_tool", input: {} }] },
    ]);
    await expect(
      runDecision(QUESTION, makeDeps({ invokeModel })),
    ).rejects.toThrow(/no actionable tool calls/i);
  });
});

describe("runDecision — mixed-turn precedence", () => {
  it("finalizes when a turn has BOTH submit_decision and scorecard_lookup (submit wins)", async () => {
    // A single turn returns a valid submit_decision plus a stray lookup for a
    // school NOT in the question. submit_decision must take precedence: the
    // lookup is ignored entirely.
    const invokeModel = scriptedInvoke([
      {
        toolCalls: [
          { toolUseId: "t1", name: "submit_decision", input: validDraft("110635") },
          { toolUseId: "t2", name: "scorecard_lookup", input: { schoolId: "999999" } },
        ],
      },
    ]);
    const lookup = vi.fn(
      async (schoolId: string): Promise<LookupResult> => ({
        fields: fullFields(18000),
        raw: { schoolId },
      }),
    );
    const { record } = await runDecision(QUESTION, makeDeps({ invokeModel, lookup }));

    expect(DecisionRecordSchema.safeParse(record).success).toBe(true);
    expect(record.chosen.schoolId).toBe("110635");
    // The stray lookup was ignored — lookup never ran for "999999".
    expect(lookup).not.toHaveBeenCalledWith("999999");
    expect(lookup).not.toHaveBeenCalled();
  });
});
