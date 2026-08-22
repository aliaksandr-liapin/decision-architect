import { describe, it, expect, vi } from "vitest";
import type { APIGatewayProxyEventV2 } from "aws-lambda";
import { makeCreateDecisionHandler } from "./createDecision.js";
import type { DecisionRecord, Question } from "../domain/decisionRecord.js";

const validQuestion: Question = {
  studentProfile: {
    budgetUsd: 25000,
    intendedMajor: "Computer Science",
    stateResidence: "CA",
    admissionRealism: "match",
  },
  candidateSchoolIds: ["110635", "243744"],
};

/** A DecisionRecord as returned by runDecision, before the snapshot key is set. */
function recordFixture(): DecisionRecord {
  return {
    decisionId: "550e8400-e29b-41d4-a716-446655440000",
    timestamp: "2024-06-19T12:00:00.000Z",
    question: validQuestion,
    options: [
      {
        schoolId: "110635",
        schoolName: "UC Berkeley",
        evidence: [],
        pros: ["Strong CS program"],
        cons: ["Large class sizes"],
        optionConfidence: 0.9,
      },
    ],
    chosen: { schoolId: "110635", rationale: "Best fit within budget" },
    overallConfidence: { modelConfidence: 0.85, dataCompleteness: 0.75 },
    // runDecision stamps a placeholder; the handler overwrites it.
    evidenceSnapshotKey: "pending-snapshot",
  };
}

/** Minimal HTTP API v2 event carrying the given body. */
function eventWithBody(body: string | undefined): APIGatewayProxyEventV2 {
  return { body } as APIGatewayProxyEventV2;
}

describe("makeCreateDecisionHandler", () => {
  it("runs the pipeline, sets the snapshot key before saving, and returns 201 with the record", async () => {
    const rawById = { "110635": { raw: true } };
    const record = recordFixture();
    const runDecision = vi.fn().mockResolvedValue({ record, rawById });
    const putSnapshot = vi
      .fn()
      .mockResolvedValue("evidence/550e8400-e29b-41d4-a716-446655440000.json");
    let savedSnapshotKey: string | undefined;
    const saveDecision = vi.fn().mockImplementation((r: DecisionRecord) => {
      // Capture the key AS SEEN at save time — proves ordering.
      savedSnapshotKey = r.evidenceSnapshotKey;
      return Promise.resolve();
    });

    const handler = makeCreateDecisionHandler({
      runDecision,
      putSnapshot,
      saveDecision,
    });

    const result = await handler(eventWithBody(JSON.stringify(validQuestion)));

    expect(result.statusCode).toBe(201);
    expect(result.headers?.["content-type"]).toBe("application/json");

    const body = JSON.parse(result.body!) as DecisionRecord;
    expect(body.evidenceSnapshotKey).toBe(
      "evidence/550e8400-e29b-41d4-a716-446655440000.json",
    );
    expect(body.decisionId).toBe(record.decisionId);

    // runDecision called with the parsed question.
    expect(runDecision).toHaveBeenCalledWith(validQuestion);
    // putSnapshot called with the decisionId and rawById.
    expect(putSnapshot).toHaveBeenCalledWith(record.decisionId, rawById);
    // saveDecision saw the record WITH the snapshot key already set.
    expect(savedSnapshotKey).toBe(
      "evidence/550e8400-e29b-41d4-a716-446655440000.json",
    );
    expect(saveDecision).toHaveBeenCalledTimes(1);
  });

  it("returns 400 and calls no deps when the body is missing", async () => {
    const runDecision = vi.fn();
    const putSnapshot = vi.fn();
    const saveDecision = vi.fn();
    const handler = makeCreateDecisionHandler({
      runDecision,
      putSnapshot,
      saveDecision,
    });

    const result = await handler(eventWithBody(undefined));

    expect(result.statusCode).toBe(400);
    expect(runDecision).not.toHaveBeenCalled();
    expect(putSnapshot).not.toHaveBeenCalled();
    expect(saveDecision).not.toHaveBeenCalled();
  });

  it("returns 400 and calls no deps when the body is not valid JSON", async () => {
    const runDecision = vi.fn();
    const putSnapshot = vi.fn();
    const saveDecision = vi.fn();
    const handler = makeCreateDecisionHandler({
      runDecision,
      putSnapshot,
      saveDecision,
    });

    const result = await handler(eventWithBody("{not json"));

    expect(result.statusCode).toBe(400);
    expect(runDecision).not.toHaveBeenCalled();
  });

  it("returns 400 with zod issues when candidateSchoolIds is empty", async () => {
    const runDecision = vi.fn();
    const putSnapshot = vi.fn();
    const saveDecision = vi.fn();
    const handler = makeCreateDecisionHandler({
      runDecision,
      putSnapshot,
      saveDecision,
    });

    const result = await handler(
      eventWithBody(
        JSON.stringify({ ...validQuestion, candidateSchoolIds: [] }),
      ),
    );

    expect(result.statusCode).toBe(400);
    const body = JSON.parse(result.body!) as { issues?: unknown[] };
    expect(Array.isArray(body.issues)).toBe(true);
    expect(runDecision).not.toHaveBeenCalled();
  });

  it("returns 400 when admissionRealism is invalid", async () => {
    const runDecision = vi.fn();
    const handler = makeCreateDecisionHandler({
      runDecision,
      putSnapshot: vi.fn(),
      saveDecision: vi.fn(),
    });

    const badProfile = {
      ...validQuestion,
      studentProfile: {
        ...validQuestion.studentProfile,
        admissionRealism: "longshot",
      },
    };

    const result = await handler(eventWithBody(JSON.stringify(badProfile)));

    expect(result.statusCode).toBe(400);
    expect(runDecision).not.toHaveBeenCalled();
  });

  it("returns 502 (not a leaked stack trace) when runDecision throws", async () => {
    const runDecision = vi
      .fn()
      .mockRejectedValue(new Error("Scorecard lookup failed for 110635: HTTP 500"));
    const putSnapshot = vi.fn();
    const saveDecision = vi.fn();
    const handler = makeCreateDecisionHandler({
      runDecision,
      putSnapshot,
      saveDecision,
    });

    const result = await handler(eventWithBody(JSON.stringify(validQuestion)));

    expect(result.statusCode).toBe(502);
    const body = JSON.parse(result.body!) as { error?: string };
    // The error message is passed through (it names the school) but no stack.
    expect(body.error).toContain("110635");
    expect(JSON.stringify(body)).not.toContain("at ");
    expect(putSnapshot).not.toHaveBeenCalled();
    expect(saveDecision).not.toHaveBeenCalled();
  });
});
