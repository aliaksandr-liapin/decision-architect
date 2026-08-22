import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "./App";
import type { DecisionRecord } from "./types";

// Mock the API module so the "Load a past decision" flow exercises the real
// getDecision wiring without any network.
vi.mock("./api", () => ({
  createDecision: vi.fn(),
  getDecision: vi.fn(),
}));

import { getDecision } from "./api";

const getDecisionMock = vi.mocked(getDecision);

function makeRecord(): DecisionRecord {
  return {
    decisionId: "abc-123",
    timestamp: "2026-06-19T00:00:00.000Z",
    question: {
      studentProfile: {
        budgetUsd: 30000,
        intendedMajor: "Computer Science",
        stateResidence: "CA",
        admissionRealism: "match",
      },
      candidateSchoolIds: ["110635"],
    },
    options: [
      {
        schoolId: "110635",
        schoolName: "UC Berkeley",
        evidence: [
          {
            field: "Net price",
            value: 18500,
            source: {
              schoolId: "110635",
              scorecardField: "latest.cost.avg_net_price.public",
              sourceUrl: "https://collegescorecard.ed.gov/school/?110635",
            },
            asOf: "2026-01-01",
          },
        ],
        pros: ["Strong CS program"],
        cons: ["Large class sizes"],
        optionConfidence: 0.8,
      },
    ],
    chosen: { schoolId: "110635", rationale: "Best fit for budget and major." },
    overallConfidence: { modelConfidence: 0.72, dataCompleteness: 0.5 },
    evidenceSnapshotKey: "snapshots/abc.json",
  };
}

describe("App: revisit a past decision", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("loads a past decision by id and renders its record", async () => {
    const record = makeRecord();
    getDecisionMock.mockResolvedValue(record);

    const user = userEvent.setup();
    render(<App />);

    await user.type(screen.getByLabelText(/decision id/i), "abc-123");
    await user.click(screen.getByRole("button", { name: /load/i }));

    expect(getDecisionMock).toHaveBeenCalledTimes(1);
    expect(getDecisionMock).toHaveBeenCalledWith("abc-123");

    // The loaded record renders through the existing DecisionView.
    expect(
      await screen.findByText(/Best fit for budget and major\./),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /18500/ })).toHaveAttribute(
      "href",
      "https://collegescorecard.ed.gov/school/?110635",
    );
  });

  it("surfaces an error when loading a past decision fails", async () => {
    getDecisionMock.mockRejectedValue(new Error("Request failed (404)"));

    const user = userEvent.setup();
    render(<App />);

    await user.type(screen.getByLabelText(/decision id/i), "missing-id");
    await user.click(screen.getByRole("button", { name: /load/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      /Request failed \(404\)/,
    );
  });
});
