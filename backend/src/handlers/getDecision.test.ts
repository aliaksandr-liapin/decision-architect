import { describe, it, expect, vi } from "vitest";
import type { APIGatewayProxyEventV2 } from "aws-lambda";
import { makeGetDecisionHandler } from "./getDecision.js";
import type { DecisionRecord } from "../domain/decisionRecord.js";

function recordFixture(): DecisionRecord {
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
      candidateSchoolIds: ["110635"],
    },
    options: [
      {
        schoolId: "110635",
        schoolName: "UC Berkeley",
        evidence: [],
        pros: [],
        cons: [],
        optionConfidence: 0.9,
      },
    ],
    chosen: { schoolId: "110635", rationale: "Best fit" },
    overallConfidence: { modelConfidence: 0.85, dataCompleteness: 0.75 },
    evidenceSnapshotKey: "evidence/550e8400.json",
  };
}

/** Minimal HTTP API v2 event with the given path parameters. */
function eventWithId(id: string | undefined): APIGatewayProxyEventV2 {
  return {
    pathParameters: id === undefined ? undefined : { id },
  } as APIGatewayProxyEventV2;
}

describe("makeGetDecisionHandler", () => {
  it("returns 200 with the record when found", async () => {
    const record = recordFixture();
    const getDecision = vi.fn().mockResolvedValue(record);
    const handler = makeGetDecisionHandler({ getDecision });

    const result = await handler(eventWithId(record.decisionId));

    expect(result.statusCode).toBe(200);
    expect(result.headers?.["content-type"]).toBe("application/json");
    const body = JSON.parse(result.body!) as DecisionRecord;
    expect(body.decisionId).toBe(record.decisionId);
    expect(getDecision).toHaveBeenCalledWith(record.decisionId);
  });

  it("returns 404 when the record is absent", async () => {
    const getDecision = vi.fn().mockResolvedValue(null);
    const handler = makeGetDecisionHandler({ getDecision });

    const result = await handler(eventWithId("does-not-exist"));

    expect(result.statusCode).toBe(404);
    expect(getDecision).toHaveBeenCalledWith("does-not-exist");
  });

  it("returns 400 when the id path parameter is missing", async () => {
    const getDecision = vi.fn();
    const handler = makeGetDecisionHandler({ getDecision });

    const result = await handler(eventWithId(undefined));

    expect(result.statusCode).toBe(400);
    expect(getDecision).not.toHaveBeenCalled();
  });
});
