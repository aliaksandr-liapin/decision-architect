import type {
  APIGatewayProxyEventV2,
  APIGatewayProxyStructuredResultV2,
} from "aws-lambda";
import {
  QuestionSchema,
  type DecisionRecord,
  type Question,
} from "../domain/decisionRecord.js";
import { runDecision as runDecisionPipeline } from "../agent/orchestrator.js";
import type { RunDecisionResult } from "../agent/orchestrator.js";
import { makeBedrockInvokeModel } from "../agent/bedrock.js";
import { scorecardLookup } from "../scorecard/client.js";
import { makeSnapshotWriter } from "../store/snapshot.js";
import { makeDecisionRepository } from "../store/repository.js";
import { BedrockRuntimeClient } from "@aws-sdk/client-bedrock-runtime";
import { S3Client } from "@aws-sdk/client-s3";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { randomUUID } from "node:crypto";

/**
 * Dependencies for the create-decision handler. All side effects are injected so
 * the handler logic is unit-tested with fakes and never touches AWS or network.
 */
export interface CreateDecisionDeps {
  /** Drives the agent pipeline and returns the record plus collected raw lookups. */
  runDecision: (question: Question) => Promise<RunDecisionResult>;
  /** Persists the raw evidence snapshot and returns its S3 key. */
  putSnapshot: (
    decisionId: string,
    rawById: Record<string, unknown>,
  ) => Promise<string>;
  /** Validates and persists the finished record. */
  saveDecision: (record: DecisionRecord) => Promise<void>;
}

/** Builds a JSON HTTP API v2 response. */
function json(
  statusCode: number,
  payload: unknown,
): APIGatewayProxyStructuredResultV2 {
  return {
    statusCode,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  };
}

/**
 * `POST /decisions` — parses and validates the question, runs the decision
 * pipeline, snapshots the raw evidence, sets the snapshot key on the record,
 * persists it, and returns 201 with the record.
 *
 * Status codes: 400 for bad input (missing/invalid JSON or schema-invalid
 * question), 502 for a downstream failure (pipeline/snapshot/save). Stack traces
 * are never leaked — only a short message derived from the error is returned.
 */
export function makeCreateDecisionHandler(deps: CreateDecisionDeps) {
  return async (
    event: APIGatewayProxyEventV2,
  ): Promise<APIGatewayProxyStructuredResultV2> => {
    // 1. Parse the body (HTTP API v2 delivers it as a JSON string).
    if (event.body === undefined || event.body === null) {
      return json(400, { error: "Request body is required" });
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(event.body);
    } catch {
      return json(400, { error: "Request body must be valid JSON" });
    }

    // 2. Validate against the exact domain question shape.
    const validation = QuestionSchema.safeParse(parsed);
    if (!validation.success) {
      return json(400, {
        error: "Invalid question",
        issues: validation.error.issues,
      });
    }
    const question = validation.data;

    // 3-5. Run the pipeline, snapshot, set the key, then save (order matters).
    try {
      const { record, rawById } = await deps.runDecision(question);
      const key = await deps.putSnapshot(record.decisionId, rawById);
      record.evidenceSnapshotKey = key;
      await deps.saveDecision(record);
      // 6. Success.
      return json(201, record);
    } catch (cause) {
      // Pass through the message (it may name a school/field) but never the stack.
      const message = cause instanceof Error ? cause.message : String(cause);
      return json(502, { error: message });
    }
  };
}

/** Reads a required environment variable or throws a clear error. */
function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

/**
 * Builds the production deps from environment and AWS clients. This thin
 * env-wiring path is not unit-tested; the logic lives in the factory above.
 * Clients are constructed on first invocation (not at module load) so importing
 * this module never reaches AWS or reads env.
 */
function buildDeps(): CreateDecisionDeps {
  const region = requireEnv("AWS_REGION");
  const modelId = requireEnv("MODEL_ID");
  const apiKey = requireEnv("DATA_GOV_API_KEY");
  const bucket = requireEnv("EVIDENCE_BUCKET");
  const table = requireEnv("DECISIONS_TABLE");

  const invokeModel = makeBedrockInvokeModel(
    new BedrockRuntimeClient({ region }),
    modelId,
  );
  const snapshotWriter = makeSnapshotWriter(new S3Client({ region }), bucket);
  const repository = makeDecisionRepository(
    DynamoDBDocumentClient.from(new DynamoDBClient({ region })),
    table,
  );

  return {
    runDecision: (question) =>
      runDecisionPipeline(question, {
        invokeModel,
        lookup: (schoolId) => scorecardLookup(schoolId, { apiKey }),
        now: () => new Date(),
        uuid: () => randomUUID(),
      }),
    putSnapshot: (decisionId, rawById) =>
      snapshotWriter.putSnapshot(decisionId, rawById),
    saveDecision: (record) => repository.saveDecision(record),
  };
}

let cachedHandler: ReturnType<typeof makeCreateDecisionHandler> | undefined;

/**
 * Default Lambda entry point. Builds the real deps on first invocation and
 * delegates to the factory.
 */
export const handler = (
  event: APIGatewayProxyEventV2,
): Promise<APIGatewayProxyStructuredResultV2> => {
  cachedHandler ??= makeCreateDecisionHandler(buildDeps());
  return cachedHandler(event);
};
