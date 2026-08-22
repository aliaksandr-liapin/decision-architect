import { describe, it, expect } from "vitest";
import {
  DecisionRecordSchema,
  EvidenceItemSchema,
  type DecisionRecord,
  type EvidenceItem,
} from "./decisionRecord.js";

const validEvidence: EvidenceItem = {
  field: "Annual net price",
  value: 18234,
  source: {
    schoolId: "110635",
    scorecardField: "latest.cost.avg_net_price.public",
    sourceUrl: "https://collegescorecard.ed.gov/school/?110635",
  },
  asOf: "2024",
};

function recordWith(overrides: Partial<DecisionRecord> = {}): DecisionRecord {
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
      candidateSchoolIds: ["110635", "243744"],
    },
    options: [
      {
        schoolId: "110635",
        schoolName: "UC Berkeley",
        evidence: [validEvidence],
        pros: ["Strong CS program"],
        cons: ["Large class sizes"],
        optionConfidence: 0.9,
      },
      {
        schoolId: "243744",
        schoolName: "Stanford University",
        evidence: [],
        pros: [],
        cons: ["Above budget"],
        optionConfidence: 0.4,
      },
    ],
    chosen: { schoolId: "110635", rationale: "Best fit within budget" },
    overallConfidence: { modelConfidence: 0.85, dataCompleteness: 0.75 },
    evidenceSnapshotKey: "snapshots/550e8400.json",
    ...overrides,
  };
}

describe("EvidenceItemSchema", () => {
  it("accepts a valid evidence item", () => {
    const result = EvidenceItemSchema.safeParse(validEvidence);
    expect(result.success).toBe(true);
  });

  it("allows value: null (a data gap)", () => {
    const result = EvidenceItemSchema.safeParse({ ...validEvidence, value: null });
    expect(result.success).toBe(true);
  });

  it("rejects an item with a missing source", () => {
    const withoutSource = {
      field: validEvidence.field,
      value: validEvidence.value,
      asOf: validEvidence.asOf,
    };
    const result = EvidenceItemSchema.safeParse(withoutSource);
    expect(result.success).toBe(false);
  });
});

describe("DecisionRecordSchema", () => {
  it("accepts a fully valid record", () => {
    const result = DecisionRecordSchema.safeParse(recordWith());
    expect(result.success).toBe(true);
  });

  it("rejects a record whose chosen.schoolId is not among options[].schoolId", () => {
    const result = DecisionRecordSchema.safeParse(
      recordWith({ chosen: { schoolId: "999999", rationale: "Not an option" } }),
    );
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(["chosen", "schoolId"]);
    }
  });
});
