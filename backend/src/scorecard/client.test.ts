import { describe, it, expect, vi, beforeEach } from "vitest";
import { scorecardLookup } from "./client.js";
import { SCORECARD_FIELDS } from "./fields.js";

const okResponse = (body: unknown) =>
  ({
    ok: true,
    status: 200,
    json: async () => body,
  }) as Response;

describe("scorecardLookup", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("maps a full API response into labeled fields and preserves raw", async () => {
    const result = {
      "latest.cost.avg_net_price.public": 18234,
      "latest.completion.completion_rate_4yr_150nt": 0.91,
      "latest.admissions.admission_rate.overall": 0.12,
      "latest.earnings.10_yrs_after_entry.median": 75000,
      "school.name": "University of Michigan-Ann Arbor",
    };
    const fetchMock = vi.fn().mockResolvedValue(okResponse({ results: [result] }));
    vi.stubGlobal("fetch", fetchMock);

    const out = await scorecardLookup("110635", { apiKey: "test-key" });

    expect(out.schoolId).toBe("110635");
    expect(out.fields).toEqual({
      netPrice: 18234,
      gradRate: 0.91,
      admissionRate: 0.12,
      medianEarnings: 75000,
      schoolName: "University of Michigan-Ann Arbor",
    });
    expect(out.raw).toEqual(result);
  });

  it("maps missing fields to null and does not throw on gaps", async () => {
    const result = {
      "latest.cost.avg_net_price.public": 18234,
      "school.name": "Partial U",
    };
    const fetchMock = vi.fn().mockResolvedValue(okResponse({ results: [result] }));
    vi.stubGlobal("fetch", fetchMock);

    const out = await scorecardLookup("110635", { apiKey: "test-key" });

    expect(out.fields).toEqual({
      netPrice: 18234,
      gradRate: null,
      admissionRate: null,
      medianEarnings: null,
      schoolName: "Partial U",
    });
  });

  it("coerces string null-sentinels (PrivacySuppressed/NULL/empty) to null", async () => {
    const result = {
      "latest.cost.avg_net_price.public": "PrivacySuppressed",
      "latest.completion.completion_rate_4yr_150nt": "NULL",
      "latest.admissions.admission_rate.overall": "",
      "latest.earnings.10_yrs_after_entry.median": 75000,
      "school.name": "Suppressed U",
    };
    const fetchMock = vi
      .fn()
      .mockResolvedValue(okResponse({ results: [result] }));
    vi.stubGlobal("fetch", fetchMock);

    const out = await scorecardLookup("110635", { apiKey: "test-key" });

    expect(out.fields).toEqual({
      netPrice: null,
      gradRate: null,
      admissionRate: null,
      medianEarnings: 75000,
      schoolName: "Suppressed U",
    });
  });

  it("maps all fields to null when results is empty", async () => {
    const fetchMock = vi.fn().mockResolvedValue(okResponse({ results: [] }));
    vi.stubGlobal("fetch", fetchMock);

    const out = await scorecardLookup("000000", { apiKey: "test-key" });

    expect(out.raw).toBeNull();
    expect(out.fields).toEqual({
      netPrice: null,
      gradRate: null,
      admissionRate: null,
      medianEarnings: null,
      schoolName: null,
    });
  });

  it("rejects with an HTTP error message when the response is not ok", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue({ ok: false, status: 500 } as Response);
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      scorecardLookup("110635", { apiKey: "test-key" }),
    ).rejects.toThrow(/scorecard.*500/i);
  });

  it("rethrows a labeled error when fetch rejects (network failure)", async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValue(new Error("getaddrinfo ENOTFOUND api.data.gov"));
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      scorecardLookup("110635", { apiKey: "test-key" }),
    ).rejects.toThrow(/scorecard lookup failed for/i);
  });

  it("rethrows a labeled error when the body is not valid JSON", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => {
        throw new SyntaxError("Unexpected token < in JSON at position 0");
      },
    } as unknown as Response);
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      scorecardLookup("110635", { apiKey: "test-key" }),
    ).rejects.toThrow(/scorecard lookup failed for/i);
  });

  it("requests a URL containing the id, api_key, and comma-joined field paths", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(okResponse({ results: [{}] }));
    vi.stubGlobal("fetch", fetchMock);

    await scorecardLookup("110635", { apiKey: "secret-key" });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const url = fetchMock.mock.calls[0][0] as string;
    expect(url).toContain("id=110635");
    expect(url).toContain("api_key=secret-key");
    const expectedFields = Object.values(SCORECARD_FIELDS).join(",");
    expect(decodeURIComponent(url)).toContain(expectedFields);
  });

  it("uses a custom base URL when provided", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(okResponse({ results: [{}] }));
    vi.stubGlobal("fetch", fetchMock);

    await scorecardLookup("110635", {
      apiKey: "k",
      baseUrl: "https://example.test/schools",
    });

    const url = fetchMock.mock.calls[0][0] as string;
    expect(url).toContain("https://example.test/schools?");
  });
});
