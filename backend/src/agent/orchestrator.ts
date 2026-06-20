import {
  DecisionRecordSchema,
  type DecisionRecord,
} from "../domain/decisionRecord.js";
import { computeDataCompleteness } from "../domain/confidence.js";
import { REQUIRED_FIELDS } from "../scorecard/fields.js";
import { buildSystemPrompt } from "./prompt.js";
import {
  TOOL_DEFINITIONS,
  SCORECARD_LOOKUP_TOOL,
  SUBMIT_DECISION_TOOL,
  type ToolDefinition,
} from "./toolSpec.js";

/**
 * A single tool call the model requested. SDK-agnostic: the Bedrock adapter
 * translates provider `toolUse` blocks into this shape.
 */
export interface ToolCall {
  toolUseId: string;
  name: string;
  input: unknown;
}

/**
 * A normalized message in the conversation. Exactly one of the optional fields
 * is populated per message; the adapter maps these to/from provider wire types.
 *  - userText: a plain user turn (the initial question).
 *  - assistantToolCalls: an assistant turn requesting tool calls.
 *  - toolResults: a user turn carrying the results of prior tool calls.
 */
export interface ConversationMessage {
  role: "user" | "assistant";
  userText?: string;
  assistantToolCalls?: ToolCall[];
  toolResults?: ToolResult[];
}

/** The result of running one tool call, fed back to the model. */
export interface ToolResult {
  toolUseId: string;
  /** JSON-serializable payload the model receives as the tool's output. */
  content: unknown;
  isError?: boolean;
}

/** The model's response: in this design it always returns >=1 tool call. */
export interface ModelResponse {
  toolCalls: ToolCall[];
}

/**
 * Provider-agnostic model invocation. Sends the conversation plus the tool
 * definitions and returns the model's tool calls.
 */
export type InvokeModel = (
  messages: ConversationMessage[],
  tools: ToolDefinition[],
) => Promise<ModelResponse>;

/** Result of a single school lookup, as the orchestrator consumes it. */
export interface LookupResult {
  fields: Record<string, number | string | null>;
  raw: unknown;
}

/** Injected dependencies — all side effects are passed in for testability. */
export interface RunDecisionDeps {
  invokeModel: InvokeModel;
  lookup: (schoolId: string) => Promise<LookupResult>;
  now: () => Date;
  uuid: () => string;
  /** Placeholder snapshot key; Phase 5 supplies the real S3 key. */
  evidenceSnapshotKey?: string;
}

/** The question posed to the agent (the DecisionRecord's `question` field). */
export type DecisionQuestion = DecisionRecord["question"];

export interface RunDecisionResult {
  record: DecisionRecord;
  /** Raw lookups collected, keyed by schoolId — for snapshotting in Phase 5. */
  rawById: Record<string, unknown>;
}

/** Max submit_decision attempts: the first try plus exactly one retry. */
const MAX_SUBMIT_ATTEMPTS = 2;

const DEFAULT_SNAPSHOT_KEY = "pending-snapshot";

/** Reads a `schoolId` string from arbitrary tool input, or throws. */
function readSchoolId(input: unknown): string {
  if (
    typeof input === "object" &&
    input !== null &&
    "schoolId" in input &&
    typeof (input as { schoolId: unknown }).schoolId === "string"
  ) {
    return (input as { schoolId: string }).schoolId;
  }
  throw new Error(
    `${SCORECARD_LOOKUP_TOOL} called without a string schoolId: ${JSON.stringify(
      input,
    )}`,
  );
}

/**
 * Finalizes a submit_decision draft into a candidate DecisionRecord. The server
 * owns the trustworthy fields: it stamps decisionId and timestamp, fixes the
 * snapshot key, and — critically — RECOMPUTES dataCompleteness from the chosen
 * option's evidence rather than trusting whatever the model put there.
 */
function finalizeDraft(
  draft: unknown,
  deps: RunDecisionDeps,
): unknown {
  const d = (draft ?? {}) as Record<string, unknown>;
  const overall = (d.overallConfidence ?? {}) as Record<string, unknown>;
  const options = Array.isArray(d.options)
    ? (d.options as Array<Record<string, unknown>>)
    : [];
  const chosen = (d.chosen ?? {}) as Record<string, unknown>;

  // Recompute dataCompleteness from the CHOSEN option's evidence. Never trust
  // the model's number — it supplies only modelConfidence.
  const chosenOption = options.find((o) => o.schoolId === chosen.schoolId);
  const chosenEvidence = Array.isArray(chosenOption?.evidence)
    ? (chosenOption.evidence as Array<{
        field: string;
        value: number | string | null;
      }>)
    : [];
  const dataCompleteness = computeDataCompleteness(chosenEvidence, [
    ...REQUIRED_FIELDS,
  ]);

  return {
    ...d,
    decisionId: deps.uuid(),
    timestamp: deps.now().toISOString(),
    evidenceSnapshotKey: deps.evidenceSnapshotKey ?? DEFAULT_SNAPSHOT_KEY,
    overallConfidence: {
      modelConfidence: overall.modelConfidence,
      dataCompleteness,
    },
  };
}

/**
 * Drives the agent loop on a question and returns a schema-valid DecisionRecord.
 *
 * Loop:
 *  1. Send the conversation to the model.
 *  2. For every `scorecard_lookup` call, run `lookup(schoolId)` and append the
 *     results as a tool-result message, then loop.
 *  3. On a `submit_decision` call, finalize the draft server-side (stamp ids,
 *     recompute dataCompleteness) and validate with the schema. If invalid,
 *     append a corrective message with the zod error and retry ONCE; if it is
 *     still invalid, throw.
 *
 * No network/AWS access lives here — everything is injected via `deps`.
 */
export async function runDecision(
  question: DecisionQuestion,
  deps: RunDecisionDeps,
): Promise<RunDecisionResult> {
  const messages: ConversationMessage[] = [
    {
      role: "user",
      userText: [
        buildSystemPrompt(),
        "",
        "Question:",
        JSON.stringify(question),
      ].join("\n"),
    },
  ];

  const rawById: Record<string, unknown> = {};
  let submitAttempts = 0;

  // Bound the loop defensively; submit attempts are the real terminator.
  for (let iteration = 0; iteration < 100; iteration++) {
    const response = await deps.invokeModel(messages, TOOL_DEFINITIONS);
    const calls = response.toolCalls;

    const submitCall = calls.find((c) => c.name === SUBMIT_DECISION_TOOL);
    if (submitCall) {
      submitAttempts++;
      const candidate = finalizeDraft(submitCall.input, deps);
      const parsed = DecisionRecordSchema.safeParse(candidate);
      if (parsed.success) {
        return { record: parsed.data, rawById };
      }

      if (submitAttempts >= MAX_SUBMIT_ATTEMPTS) {
        throw new Error(
          `submit_decision produced an invalid DecisionRecord after ${submitAttempts} attempts: ${parsed.error.message}`,
        );
      }

      // Record the assistant's (invalid) submit, then a corrective tool result
      // carrying the zod error so the model can fix it on the retry.
      messages.push({ role: "assistant", assistantToolCalls: [submitCall] });
      messages.push({
        role: "user",
        toolResults: [
          {
            toolUseId: submitCall.toolUseId,
            isError: true,
            content: {
              error: "DecisionRecord failed validation. Fix and resubmit.",
              issues: parsed.error.issues,
            },
          },
        ],
      });
      continue;
    }

    const lookupCalls = calls.filter((c) => c.name === SCORECARD_LOOKUP_TOOL);
    if (lookupCalls.length === 0) {
      throw new Error(
        `Model returned no actionable tool calls: ${JSON.stringify(
          calls.map((c) => c.name),
        )}`,
      );
    }

    // Record the assistant's tool-call turn.
    messages.push({ role: "assistant", assistantToolCalls: lookupCalls });

    // Run each requested lookup and append the results.
    const toolResults: ToolResult[] = [];
    for (const call of lookupCalls) {
      const schoolId = readSchoolId(call.input);
      const result = await deps.lookup(schoolId);
      rawById[schoolId] = result.raw;
      toolResults.push({
        toolUseId: call.toolUseId,
        content: { schoolId, fields: result.fields },
      });
    }
    messages.push({ role: "user", toolResults });
  }

  throw new Error("runDecision exceeded the maximum number of iterations");
}
