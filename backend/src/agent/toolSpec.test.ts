import { describe, it, expect } from "vitest";
import {
  TOOL_DEFINITIONS,
  AVAILABLE_FIELDS,
  SCORECARD_LOOKUP_TOOL,
  SUBMIT_DECISION_TOOL,
  scorecardLookupTool,
  submitDecisionTool,
} from "./toolSpec.js";
import { SCORECARD_FIELDS } from "../scorecard/fields.js";

describe("TOOL_DEFINITIONS", () => {
  it("exposes both tool names", () => {
    const names = TOOL_DEFINITIONS.map((t) => t.name);
    expect(names).toContain(SCORECARD_LOOKUP_TOOL);
    expect(names).toContain(SUBMIT_DECISION_TOOL);
  });

  it("every tool has a name, description, and object inputSchema", () => {
    for (const tool of TOOL_DEFINITIONS) {
      expect(typeof tool.name).toBe("string");
      expect(tool.description.length).toBeGreaterThan(0);
      expect(tool.inputSchema).toMatchObject({ type: "object" });
    }
  });
});

describe("scorecard_lookup tool", () => {
  it("requires schoolId in its input schema", () => {
    const schema = scorecardLookupTool.inputSchema as {
      properties: Record<string, unknown>;
      required: string[];
    };
    expect(schema.properties).toHaveProperty("schoolId");
    expect(schema.required).toContain("schoolId");
  });
});

describe("submit_decision tool", () => {
  it("input schema references options and chosen", () => {
    const schema = submitDecisionTool.inputSchema as {
      properties: Record<string, unknown>;
      required: string[];
    };
    expect(schema.properties).toHaveProperty("options");
    expect(schema.properties).toHaveProperty("chosen");
    expect(schema.required).toEqual(
      expect.arrayContaining(["options", "chosen"]),
    );
  });

  it("does NOT require server-set fields (decisionId/timestamp/dataCompleteness/evidenceSnapshotKey)", () => {
    const schema = submitDecisionTool.inputSchema as {
      properties: Record<string, unknown>;
    };
    expect(schema.properties).not.toHaveProperty("decisionId");
    expect(schema.properties).not.toHaveProperty("timestamp");
    expect(schema.properties).not.toHaveProperty("evidenceSnapshotKey");
    const confidence = schema.properties.overallConfidence as {
      properties: Record<string, unknown>;
    };
    expect(confidence.properties).toHaveProperty("modelConfidence");
    expect(confidence.properties).not.toHaveProperty("dataCompleteness");
  });
});

describe("AVAILABLE_FIELDS", () => {
  it("maps the canonical SCORECARD_FIELDS keys", () => {
    expect(AVAILABLE_FIELDS).toEqual(Object.keys(SCORECARD_FIELDS));
  });
});
