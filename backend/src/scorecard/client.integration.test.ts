import { describe, it, expect } from "vitest";
import { scorecardLookup } from "./client.js";
import { REQUIRED_FIELDS } from "./fields.js";

/**
 * Live integration test against the real College Scorecard API. This is the
 * only thing that proves the configured field paths actually resolve against
 * production data.
 *
 * It is OPT-IN: skipped entirely unless DATA_GOV_API_KEY is set, so it never
 * fails CI or local runs that lack a key. Never hardcode a key here.
 */
const apiKey = process.env.DATA_GOV_API_KEY;

describe.skipIf(!apiKey)("scorecardLookup (live integration)", () => {
  it("returns a sane shape for a stable school id", async () => {
    // University of Michigan-Ann Arbor — a stable, long-lived id.
    const out = await scorecardLookup("110635", { apiKey: apiKey as string });

    expect(out.schoolId).toBe("110635");
    expect(typeof out.fields.schoolName).toBe("string");
    expect((out.fields.schoolName as string).length).toBeGreaterThan(0);

    for (const field of REQUIRED_FIELDS) {
      const value = out.fields[field];
      const isNumberOrNull = typeof value === "number" || value === null;
      expect(isNumberOrNull).toBe(true);
    }
  }, 15000);
});
