// Minimal local mirror of the backend DecisionRecord shape.
// Intentionally duplicated in the frontend — we do NOT import backend
// source across the npm workspace boundary.

export type AdmissionRealism = "reach" | "match" | "safety";

export interface StudentProfile {
  budgetUsd: number;
  intendedMajor: string;
  stateResidence: string;
  admissionRealism: AdmissionRealism;
}

export interface Question {
  studentProfile: StudentProfile;
  candidateSchoolIds: string[];
}

export interface EvidenceSource {
  schoolId: string;
  scorecardField: string;
  sourceUrl: string;
}

export interface EvidenceItem {
  field: string;
  value: number | string | null;
  source: EvidenceSource;
  asOf: string;
}

export interface DecisionOption {
  schoolId: string;
  schoolName: string;
  evidence: EvidenceItem[];
  pros: string[];
  cons: string[];
  optionConfidence: number;
}

export interface DecisionRecord {
  decisionId: string;
  timestamp: string;
  question: Question;
  options: DecisionOption[];
  chosen: { schoolId: string; rationale: string };
  overallConfidence: {
    modelConfidence: number;
    dataCompleteness: number;
  };
  evidenceSnapshotKey: string;
}
