import { useState } from "react";
import { createDecision, getDecision } from "./api";
import { DecisionForm } from "./components/DecisionForm";
import { DecisionView } from "./components/DecisionView";
import type { DecisionRecord, Question } from "./types";

export function App() {
  const [record, setRecord] = useState<DecisionRecord | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pastId, setPastId] = useState("");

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

  async function handleLoadPast(event: React.FormEvent) {
    event.preventDefault();
    const id = pastId.trim();
    if (!id) return;
    setLoading(true);
    setError(null);
    setRecord(null);
    try {
      const result = await getDecision(id);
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

      <form onSubmit={handleLoadPast} aria-label="Load a past decision">
        <h2>Revisit a past decision</h2>
        <p>
          Every decision is stored with a stable id. Enter one to reload its
          full, verifiable record.
        </p>
        <label htmlFor="past-decision-id">Decision id</label>
        <input
          id="past-decision-id"
          name="past-decision-id"
          value={pastId}
          onChange={(e) => setPastId(e.target.value)}
          disabled={loading}
        />
        <button type="submit" disabled={loading || pastId.trim() === ""}>
          Load
        </button>
      </form>

      {loading && <p role="status">Loading decision…</p>}
      {error && (
        <p role="alert" style={{ color: "crimson" }}>
          {error}
        </p>
      )}
      {record && <DecisionView record={record} />}
    </main>
  );
}
