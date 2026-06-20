import type {
  APIGatewayProxyEventV2,
  APIGatewayProxyStructuredResultV2,
} from "aws-lambda";
import { makeDecisionRepository } from "../store/repository.js";
import type { DecisionRecord } from "../domain/decisionRecord.js";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";

/**
 * Dependencies for the get-decision handler. The lookup is injected so the
 * handler logic is unit-tested with fakes and never touches AWS.
 */
export interface GetDecisionDeps {
  /** Fetches a record by id, or null if absent. */
  getDecision: (id: string) => Promise<DecisionRecord | null>;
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
 * `GET /decisions/{id}` — reads the id from the path, fetches the record, and
 * returns 200 with it. Missing id -> 400; record not found -> 404.
 */
export function makeGetDecisionHandler(deps: GetDecisionDeps) {
  return async (
    event: APIGatewayProxyEventV2,
  ): Promise<APIGatewayProxyStructuredResultV2> => {
    const id = event.pathParameters?.id;
    if (id === undefined || id === "") {
      return json(400, { error: "Path parameter 'id' is required" });
    }

    const record = await deps.getDecision(id);
    if (record === null) {
      return json(404, { error: `Decision not found: ${id}` });
    }
    return json(200, record);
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
 * Builds the production deps from environment and AWS clients on first
 * invocation (not at module load). This thin env-wiring path is not unit-tested.
 */
function buildDeps(): GetDecisionDeps {
  const region = requireEnv("AWS_REGION");
  const table = requireEnv("DECISIONS_TABLE");
  const repository = makeDecisionRepository(
    DynamoDBDocumentClient.from(new DynamoDBClient({ region })),
    table,
  );
  return { getDecision: (id) => repository.getDecision(id) };
}

let cachedHandler: ReturnType<typeof makeGetDecisionHandler> | undefined;

/**
 * Default Lambda entry point. Builds the real deps on first invocation and
 * delegates to the factory.
 */
export const handler = (
  event: APIGatewayProxyEventV2,
): Promise<APIGatewayProxyStructuredResultV2> => {
  cachedHandler ??= makeGetDecisionHandler(buildDeps());
  return cachedHandler(event);
};
