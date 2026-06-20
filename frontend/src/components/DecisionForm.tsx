import { useState, type FormEvent } from "react";
import type { AdmissionRealism, Question } from "../types";

export interface DecisionFormProps {
  onSubmit: (question: Question) => void;
  disabled?: boolean;
}

const REALISM_OPTIONS: AdmissionRealism[] = ["reach", "match", "safety"];

function parseSchoolIds(raw: string): string[] {
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

export function DecisionForm({ onSubmit, disabled }: DecisionFormProps) {
  const [budgetUsd, setBudgetUsd] = useState("");
  const [intendedMajor, setIntendedMajor] = useState("");
  const [stateResidence, setStateResidence] = useState("");
  const [admissionRealism, setAdmissionRealism] =
    useState<AdmissionRealism>("reach");
  const [schoolIdsRaw, setSchoolIdsRaw] = useState("");
  const [error, setError] = useState<string | null>(null);

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const candidateSchoolIds = parseSchoolIds(schoolIdsRaw);
    if (candidateSchoolIds.length === 0) {
      setError("Enter at least one candidate school ID.");
      return;
    }
    setError(null);
    onSubmit({
      studentProfile: {
        budgetUsd: Number(budgetUsd),
        intendedMajor,
        stateResidence,
        admissionRealism,
      },
      candidateSchoolIds,
    });
  }

  return (
    <form onSubmit={handleSubmit} aria-label="Decision request">
      <div>
        <label htmlFor="budgetUsd">Budget (USD)</label>
        <input
          id="budgetUsd"
          type="number"
          min={0}
          value={budgetUsd}
          onChange={(e) => setBudgetUsd(e.target.value)}
        />
      </div>

      <div>
        <label htmlFor="intendedMajor">Intended major</label>
        <input
          id="intendedMajor"
          type="text"
          value={intendedMajor}
          onChange={(e) => setIntendedMajor(e.target.value)}
        />
      </div>

      <div>
        <label htmlFor="stateResidence">State residence</label>
        <input
          id="stateResidence"
          type="text"
          value={stateResidence}
          onChange={(e) => setStateResidence(e.target.value)}
        />
      </div>

      <div>
        <label htmlFor="admissionRealism">Admission realism</label>
        <select
          id="admissionRealism"
          value={admissionRealism}
          onChange={(e) =>
            setAdmissionRealism(e.target.value as AdmissionRealism)
          }
        >
          {REALISM_OPTIONS.map((opt) => (
            <option key={opt} value={opt}>
              {opt}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label htmlFor="candidateSchoolIds">
          Candidate school IDs (comma-separated)
        </label>
        <input
          id="candidateSchoolIds"
          type="text"
          value={schoolIdsRaw}
          onChange={(e) => setSchoolIdsRaw(e.target.value)}
        />
      </div>

      {error && (
        <p role="alert" style={{ color: "crimson" }}>
          {error}
        </p>
      )}

      <button type="submit" disabled={disabled}>
        Submit decision
      </button>
    </form>
  );
}
