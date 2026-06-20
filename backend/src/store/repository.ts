import {
  DynamoDBDocumentClient,
  PutCommand,
  GetCommand,
} from "@aws-sdk/lib-dynamodb";
import {
  DecisionRecordSchema,
  type DecisionRecord,
} from "../domain/decisionRecord.js";

/** Persists and retrieves DecisionRecords, validating on the way in and out. */
export interface DecisionRepository {
  /**
   * Validates the record with the schema and throws if invalid (an invalid
   * record is NEVER persisted), then writes it to the table.
   */
  saveDecision(record: DecisionRecord): Promise<void>;
  /**
   * Fetches a record by id. Returns `null` if absent. If a stored item is
   * found, it is re-validated through the schema so corrupt data is caught.
   */
  getDecision(id: string): Promise<DecisionRecord | null>;
}

/**
 * Factory for the DynamoDB-backed DecisionRecord repository. The document
 * client is injected so tests can supply a mocked client; no client is
 * constructed at module load time.
 */
export function makeDecisionRepository(
  docClient: DynamoDBDocumentClient,
  tableName: string,
): DecisionRepository {
  return {
    async saveDecision(record) {
      // Validate before writing — never persist an invalid record.
      const valid = DecisionRecordSchema.parse(record);
      await docClient.send(
        new PutCommand({ TableName: tableName, Item: valid }),
      );
    },

    async getDecision(id) {
      const result = await docClient.send(
        new GetCommand({ TableName: tableName, Key: { decisionId: id } }),
      );
      if (!result.Item) {
        return null;
      }
      // Re-validate stored data so corruption surfaces on read.
      return DecisionRecordSchema.parse(result.Item);
    },
  };
}
