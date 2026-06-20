import { useState } from "react";
import { createDecision } from "./api";
import { DecisionForm } from "./components/DecisionForm";
import { DecisionView } from "./components/DecisionView";
import type { DecisionRecord, Question } from "./types";

export function App() {
  const [record, setRecord] = useState<DecisionRecord | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(question: Question) {
    setLoading(true);
    setError(null);
    setRecord(null);
    try {
      const result = await createDecision(question);
      setRecord(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main>
      <h1>Decision Architect</h1>
      <p>
        Submit a college decision request. Every cited fact in the result links
        straight to its official College Scorecard source for one-click
        verification.
      </p>

      <DecisionForm onSubmit={handleSubmit} disabled={loading} />

      {loading && <p role="status">Generating decision…</p>}
      {error && (
        <p role="alert" style={{ color: "crimson" }}>
          {error}
        </p>
      )}
      {record && <DecisionView record={record} />}
    </main>
  );
}
