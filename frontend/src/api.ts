import type { DecisionRecord, Question } from "./types";

const API_URL = import.meta.env.VITE_API_URL ?? "";

async function parseJsonOrThrow(res: Response): Promise<DecisionRecord> {
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(
      `Request failed (${res.status} ${res.statusText})${body ? `: ${body}` : ""}`,
    );
  }
  return (await res.json()) as DecisionRecord;
}

export async function createDecision(
  question: Question,
): Promise<DecisionRecord> {
  const res = await fetch(`${API_URL}/decisions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(question),
  });
  return parseJsonOrThrow(res);
}

export async function getDecision(id: string): Promise<DecisionRecord> {
  const res = await fetch(`${API_URL}/decisions/${encodeURIComponent(id)}`);
  return parseJsonOrThrow(res);
}
