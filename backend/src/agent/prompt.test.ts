import { describe, it, expect } from "vitest";
import { buildSystemPrompt } from "./prompt.js";
import {
  SCORECARD_LOOKUP_TOOL,
  SUBMIT_DECISION_TOOL,
  AVAILABLE_FIELDS,
} from "./toolSpec.js";

describe("buildSystemPrompt", () => {
  const prompt = buildSystemPrompt();

  it("instructs the model never to invent or fabricate facts", () => {
    expect(prompt).toMatch(/never (invent|fabricate)/i);
  });

  it("names both tools so the model knows the loop", () => {
    expect(prompt).toContain(SCORECARD_LOOKUP_TOOL);
    expect(prompt).toContain(SUBMIT_DECISION_TOOL);
  });

  it("tells the model to look up every candidate before deciding", () => {
    expect(prompt).toMatch(/every candidate/i);
  });

  it("requires null for missing data rather than a guess", () => {
    expect(prompt).toMatch(/null/i);
  });

  it("enumerates the available evidence fields", () => {
    for (const field of AVAILABLE_FIELDS) {
      expect(prompt).toContain(field);
    }
  });

  it("constrains chosen.schoolId to the candidates", () => {
    expect(prompt).toMatch(/chosen\.schoolId/);
  });
});
