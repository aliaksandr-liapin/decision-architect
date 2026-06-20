import { describe, it, expect } from "vitest";
import { SCORECARD_FIELDS, REQUIRED_FIELDS, schoolUrl } from "./fields.js";

describe("schoolUrl", () => {
  it("builds the College Scorecard deep link for a school id", () => {
    expect(schoolUrl("110635")).toBe(
      "https://collegescorecard.ed.gov/school/?110635",
    );
  });
});

describe("REQUIRED_FIELDS", () => {
  it("every required field is a key of SCORECARD_FIELDS", () => {
    for (const field of REQUIRED_FIELDS) {
      expect(SCORECARD_FIELDS).toHaveProperty(field);
    }
  });
});
