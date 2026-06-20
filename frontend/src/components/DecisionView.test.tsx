import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { DecisionView } from "./DecisionView";
import type { DecisionRecord } from "../types";

const SCORECARD_URL = "https://collegescorecard.ed.gov/school/?110635";

function makeRecord(): DecisionRecord {
  return {
    decisionId: "11111111-1111-1111-1111-111111111111",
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
              sourceUrl: SCORECARD_URL,
            },
            asOf: "2026-01-01",
          },
          {
            field: "Median earnings",
            value: null,
            source: {
              schoolId: "110635",
              scorecardField: "latest.earnings.median",
              sourceUrl: "https://collegescorecard.ed.gov/school/?110635#earnings",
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

describe("DecisionView", () => {
  it("renders the chosen school and rationale", () => {
    render(<DecisionView record={makeRecord()} />);
    expect(screen.getAllByText(/UC Berkeley/).length).toBeGreaterThan(0);
    expect(
      screen.getByText(/Best fit for budget and major\./),
    ).toBeInTheDocument();
  });

  it("renders both confidence numbers", () => {
    render(<DecisionView record={makeRecord()} />);
    // 0.72 model confidence and 0.5 data completeness should both surface.
    expect(screen.getByText(/0\.72/)).toBeInTheDocument();
    expect(screen.getByText(/0\.5/)).toBeInTheDocument();
    expect(screen.getByText(/model confidence/i)).toBeInTheDocument();
    expect(screen.getByText(/data completeness/i)).toBeInTheDocument();
  });

  it("renders each evidence value as a link to the official Scorecard source", () => {
    render(<DecisionView record={makeRecord()} />);
    const link = screen.getByRole("link", { name: /18500/ });
    expect(link).toHaveAttribute("href", SCORECARD_URL);
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("renders a 'no data' affordance for null values, not a broken link or 'null'", () => {
    render(<DecisionView record={makeRecord()} />);
    const earningsRow = screen.getByText("Median earnings").closest("tr");
    expect(earningsRow).not.toBeNull();
    const row = within(earningsRow as HTMLElement);
    expect(row.getByText(/no data/i)).toBeInTheDocument();
    // The value cell must not render the literal string "null".
    expect(row.queryByText("null")).not.toBeInTheDocument();
  });

  it("shows a Verify affordance per evidence row", () => {
    render(<DecisionView record={makeRecord()} />);
    expect(screen.getAllByRole("link", { name: /verify/i }).length).toBe(2);
  });
});
