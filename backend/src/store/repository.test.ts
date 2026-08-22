import { describe, it, expect, beforeEach } from "vitest";
import { mockClient } from "aws-sdk-client-mock";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  DynamoDBDocumentClient,
  PutCommand,
  GetCommand,
} from "@aws-sdk/lib-dynamodb";
import { makeDecisionRepository } from "./repository.js";
import type { DecisionRecord } from "../domain/decisionRecord.js";

const ddbMock = mockClient(DynamoDBDocumentClient);

const TABLE = "DecisionRecords";
const DECISION_ID = "550e8400-e29b-41d4-a716-446655440000";

/** Build a schema-valid DecisionRecord, overridable for negative cases. */
function validRecord(overrides: Partial<DecisionRecord> = {}): DecisionRecord {
  return {
    decisionId: DECISION_ID,
    timestamp: "2024-06-19T12:00:00.000Z",
    question: {
      studentProfile: {
        budgetUsd: 25000,
        intendedMajor: "Computer Science",
        stateResidence: "CA",
        admissionRealism: "match",
      },
      candidateSchoolIds: ["110635"],
    },
    options: [
      {
        schoolId: "110635",
        schoolName: "Test U",
        evidence: [
          {
            field: "netPrice",
            value: 18000,
            source: {
              schoolId: "110635",
              scorecardField: "netPrice",
              sourceUrl: "https://collegescorecard.ed.gov/school/?110635",
            },
            asOf: "2024",
          },
        ],
        pros: ["affordable"],
        cons: [],
        optionConfidence: 0.8,
      },
    ],
    chosen: { schoolId: "110635", rationale: "best fit within budget" },
    overallConfidence: { modelConfidence: 0.9, dataCompleteness: 0.8 },
    evidenceSnapshotKey: `evidence/${DECISION_ID}.json`,
    ...overrides,
  };
}

function makeRepo() {
  const docClient = DynamoDBDocumentClient.from(new DynamoDBClient({}));
  return makeDecisionRepository(docClient, TABLE);
}

describe("makeDecisionRepository", () => {
  beforeEach(() => {
    ddbMock.reset();
  });

  describe("saveDecision", () => {
    it("validates then writes a PutCommand with the correct table and item", async () => {
      ddbMock.on(PutCommand).resolves({});
      const repo = makeRepo();
      const record = validRecord();

      await repo.saveDecision(record);

      const calls = ddbMock.commandCalls(PutCommand);
      expect(calls).toHaveLength(1);
      expect(calls[0].args[0].input).toEqual({
        TableName: TABLE,
        Item: record,
      });
    });

    it("throws on an invalid record and does NOT send a Put", async () => {
      ddbMock.on(PutCommand).resolves({});
      const repo = makeRepo();
      // chosen.schoolId is not among the options -> schema refine fails.
      const bad = validRecord({
        chosen: { schoolId: "999999", rationale: "nope" },
      });

      await expect(repo.saveDecision(bad)).rejects.toThrow();
      expect(ddbMock.commandCalls(PutCommand)).toHaveLength(0);
    });
  });

  describe("getDecision", () => {
    it("returns the typed record when the item exists", async () => {
      const record = validRecord();
      ddbMock.on(GetCommand).resolves({ Item: record });
      const repo = makeRepo();

      const got = await repo.getDecision(DECISION_ID);

      expect(got).toEqual(record);
      const calls = ddbMock.commandCalls(GetCommand);
      expect(calls).toHaveLength(1);
      expect(calls[0].args[0].input).toEqual({
        TableName: TABLE,
        Key: { decisionId: DECISION_ID },
      });
    });

    it("returns null when no item is found", async () => {
      ddbMock.on(GetCommand).resolves({});
      const repo = makeRepo();

      const got = await repo.getDecision(DECISION_ID);

      expect(got).toBeNull();
    });

    it("throws when the stored item is corrupt", async () => {
      ddbMock.on(GetCommand).resolves({ Item: { decisionId: DECISION_ID } });
      const repo = makeRepo();

      await expect(repo.getDecision(DECISION_ID)).rejects.toThrow();
    });
  });
});
