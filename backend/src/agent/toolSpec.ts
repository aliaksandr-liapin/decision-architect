import { SCORECARD_FIELDS } from "../scorecard/fields.js";

/**
 * A model-agnostic tool definition. The orchestrator and prompt depend only on
 * this normalized shape; the concrete provider adapter (e.g. Bedrock Converse)
 * translates it into the provider's tool-config wire format. `inputSchema` is a
 * plain JSON Schema object.
 */
export interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

/** Canonical tool name the model calls to gather a school's evidence. */
export const SCORECARD_LOOKUP_TOOL = "scorecard_lookup";

/** Canonical tool name the model calls to emit its final DecisionRecord draft. */
export const SUBMIT_DECISION_TOOL = "submit_decision";

/**
 * The canonical evidence field labels (keys of {@link SCORECARD_FIELDS}) the
 * model may cite. Exposed so the system prompt can enumerate the exact set of
 * available fields and discourage invented ones.
 */
export const AVAILABLE_FIELDS = Object.keys(SCORECARD_FIELDS);

/** JSON Schema for a single cited evidence item in the decision draft. */
const evidenceItemSchema: Record<string, unknown> = {
  type: "object",
  properties: {
    field: { type: "string", description: "Human-readable evidence label." },
    value: {
      type: ["number", "string", "null"],
      description:
        "The cited value, or null when the lookup returned no value for this field. Never invent a value.",
    },
    source: {
      type: "object",
      properties: {
        schoolId: { type: "string" },
        scorecardField: {
          type: "string",
          description: "The Scorecard field path this value came from.",
        },
        sourceUrl: {
          type: "string",
          description: "The public College Scorecard deep link for the school.",
        },
      },
      required: ["schoolId", "scorecardField", "sourceUrl"],
    },
    asOf: { type: "string", description: "The vintage of the value, e.g. a year." },
  },
  required: ["field", "value", "source", "asOf"],
};

/** JSON Schema for a single candidate option in the decision draft. */
const optionSchema: Record<string, unknown> = {
  type: "object",
  properties: {
    schoolId: { type: "string" },
    schoolName: { type: "string" },
    evidence: { type: "array", items: evidenceItemSchema },
    pros: { type: "array", items: { type: "string" } },
    cons: { type: "array", items: { type: "string" } },
    optionConfidence: {
      type: "number",
      minimum: 0,
      maximum: 1,
      description: "Per-option confidence, 0..1.",
    },
  },
  required: [
    "schoolId",
    "schoolName",
    "evidence",
    "pros",
    "cons",
    "optionConfidence",
  ],
};

/**
 * Tool the model calls (once per candidate school) to gather evidence.
 * Input is just the school id; the orchestrator runs the actual lookup and
 * feeds the result back.
 */
export const scorecardLookupTool: ToolDefinition = {
  name: SCORECARD_LOOKUP_TOOL,
  description:
    "Look up a single college's published Scorecard facts (net price, " +
    "graduation rate, admission rate, median earnings, name). Call this once " +
    "for EVERY candidate school before deciding.",
  inputSchema: {
    type: "object",
    properties: {
      schoolId: {
        type: "string",
        description: "The College Scorecard school id to look up.",
      },
    },
    required: ["schoolId"],
  },
};

/**
 * Tool the model calls exactly once to submit its final structured answer.
 * The payload is the DecisionRecord DRAFT: the server attaches decisionId,
 * timestamp, evidenceSnapshotKey, and RECOMPUTES dataCompleteness — so those
 * are intentionally NOT part of this schema. The model supplies only
 * `overallConfidence.modelConfidence`.
 */
export const submitDecisionTool: ToolDefinition = {
  name: SUBMIT_DECISION_TOOL,
  description:
    "Submit the final decision as a structured record. Include every " +
    "candidate as an option with cited evidence, and choose exactly one of " +
    "the candidates. Do NOT set decisionId, timestamp, dataCompleteness, or " +
    "evidenceSnapshotKey — the server fills those in.",
  inputSchema: {
    type: "object",
    properties: {
      question: {
        type: "object",
        properties: {
          studentProfile: {
            type: "object",
            properties: {
              budgetUsd: { type: "number", minimum: 0 },
              intendedMajor: { type: "string" },
              stateResidence: { type: "string" },
              admissionRealism: {
                type: "string",
                enum: ["reach", "match", "safety"],
              },
            },
            required: [
              "budgetUsd",
              "intendedMajor",
              "stateResidence",
              "admissionRealism",
            ],
          },
          candidateSchoolIds: {
            type: "array",
            items: { type: "string" },
            minItems: 1,
          },
        },
        required: ["studentProfile", "candidateSchoolIds"],
      },
      options: { type: "array", items: optionSchema, minItems: 1 },
      chosen: {
        type: "object",
        properties: {
          schoolId: {
            type: "string",
            description: "Must be one of options[].schoolId.",
          },
          rationale: { type: "string" },
        },
        required: ["schoolId", "rationale"],
      },
      overallConfidence: {
        type: "object",
        properties: {
          modelConfidence: { type: "number", minimum: 0, maximum: 1 },
        },
        required: ["modelConfidence"],
      },
    },
    required: ["question", "options", "chosen", "overallConfidence"],
  },
};

/** Both tool definitions, in the order the model should generally use them. */
export const TOOL_DEFINITIONS: ToolDefinition[] = [
  scorecardLookupTool,
  submitDecisionTool,
];
