import { describe, it, expect } from "vitest";
import { computeDataCompleteness } from "./confidence.js";

describe("computeDataCompleteness", () => {
  const required = ["netPrice", "gradRate", "medianEarnings", "admitRate"];

  it("returns 1.0 when all required fields are present and non-null", () => {
    const evidence = [
      { field: "netPrice", value: 18234 },
      { field: "gradRate", value: 0.91 },
      { field: "medianEarnings", value: 75000 },
      { field: "admitRate", value: "12%" },
    ];
    expect(computeDataCompleteness(evidence, required)).toBe(1);
  });

  it("counts null values as MISSING", () => {
    const evidence = [{ field: "netPrice", value: null }];
    expect(computeDataCompleteness(evidence, ["netPrice"])).toBe(0);
  });

  it("returns 0.5 when half of the required fields are present", () => {
    const evidence = [
      { field: "netPrice", value: 18234 },
      { field: "gradRate", value: 0.91 },
    ];
    expect(computeDataCompleteness(evidence, required)).toBe(0.5);
  });
});
