import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { DecisionView } from "./DecisionView";
import type { DecisionRecord } from "../types";

// Distinct Scorecard source URLs, one per valued evidence item, so that we can
// assert each rendered value links to *its own* source rather than a shared one.
const BERKELEY_NET_PRICE_URL = "https://collegescorecard.ed.gov/school/?110635";
const BERKELEY_EARNINGS_URL =
  "https://collegescorecard.ed.gov/school/?110635#earnings";
const STANFORD_NET_PRICE_URL = "https://collegescorecard.ed.gov/school/?243744";
const STANFORD_GRAD_RATE_URL =
  "https://collegescorecard.ed.gov/school/?243744#completion";

// Every Scorecard source URL that appears in the fixture, used to pick out the
// per-value links from among all anchors (e.g. the "Verify" links share hrefs).
const ALL_SOURCE_URLS = new Set([
  BERKELEY_NET_PRICE_URL,
  BERKELEY_EARNINGS_URL,
  STANFORD_NET_PRICE_URL,
  STANFORD_GRAD_RATE_URL,
]);

// Total non-null evidence items across BOTH options. The headline guarantee is
// that EVERY such value renders as a link to its own source, so this is the
// expected number of per-value links.
const NON_NULL_EVIDENCE_COUNT = 3;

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
      candidateSchoolIds: ["110635", "243744"],
    },
    options: [
      {
        // Chosen option: one valued item + one null item.
        schoolId: "110635",
        schoolName: "UC Berkeley",
        evidence: [
          {
            field: "Net price",
            value: 18500,
            source: {
              schoolId: "110635",
              scorecardField: "latest.cost.avg_net_price.public",
              sourceUrl: BERKELEY_NET_PRICE_URL,
            },
            asOf: "2026-01-01",
          },
          {
            field: "Median earnings",
            value: null,
            source: {
              schoolId: "110635",
              scorecardField: "latest.earnings.median",
              sourceUrl: BERKELEY_EARNINGS_URL,
            },
            asOf: "2026-01-01",
          },
        ],
        pros: ["Strong CS program"],
        cons: ["Large class sizes"],
        optionConfidence: 0.8,
      },
      {
        // Non-chosen option: still carries its own valued evidence, each with a
        // distinct href, plus a null-valued item.
        schoolId: "243744",
        schoolName: "Stanford",
        evidence: [
          {
            field: "Net price",
            value: 21000,
            source: {
              schoolId: "243744",
              scorecardField: "latest.cost.avg_net_price.private",
              sourceUrl: STANFORD_NET_PRICE_URL,
            },
            asOf: "2026-01-01",
          },
          {
            field: "Graduation rate",
            value: "94%",
            source: {
              schoolId: "243744",
              scorecardField: "latest.completion.rate",
              sourceUrl: STANFORD_GRAD_RATE_URL,
            },
            asOf: "2026-01-01",
          },
          {
            field: "Median earnings",
            value: null,
            source: {
              schoolId: "243744",
              scorecardField: "latest.earnings.median",
              sourceUrl: "https://collegescorecard.ed.gov/school/?243744#earnings",
            },
            asOf: "2026-01-01",
          },
        ],
        pros: ["High graduation rate"],
        cons: ["Above budget"],
        optionConfidence: 0.65,
      },
    ],
    chosen: { schoolId: "110635", rationale: "Best fit for budget and major." },
    overallConfidence: { modelConfidence: 0.72, dataCompleteness: 0.5 },
    evidenceSnapshotKey: "snapshots/abc.json",
  };
}

// A per-value link is an anchor that points at a Scorecard source URL but is NOT
// the "Verify" affordance (Verify links share the same href).
function getValueLinks(): HTMLAnchorElement[] {
  return screen
    .getAllByRole("link")
    .filter(
      (el): el is HTMLAnchorElement =>
        el instanceof HTMLAnchorElement &&
        ALL_SOURCE_URLS.has(el.getAttribute("href") ?? "") &&
        !/verify/i.test(el.textContent ?? ""),
    );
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
    expect(link).toHaveAttribute("href", BERKELEY_NET_PRICE_URL);
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("links EVERY evidence value across ALL options to its own source", () => {
    render(<DecisionView record={makeRecord()} />);
    const valueLinks = getValueLinks();

    // One value-link per non-null evidence item, summed across BOTH options.
    expect(valueLinks).toHaveLength(NON_NULL_EVIDENCE_COUNT);

    // Each value-link points at a real Scorecard source and carries safe
    // target/rel attributes.
    for (const link of valueLinks) {
      expect(ALL_SOURCE_URLS.has(link.getAttribute("href") ?? "")).toBe(true);
      expect(link).toHaveAttribute("target", "_blank");
      expect(link).toHaveAttribute("rel", "noopener noreferrer");
    }

    // Every distinct non-null source URL is actually used (no value collapses
    // onto a shared href).
    const usedHrefs = new Set(valueLinks.map((l) => l.getAttribute("href")));
    expect(usedHrefs).toEqual(
      new Set([
        BERKELEY_NET_PRICE_URL,
        STANFORD_NET_PRICE_URL,
        STANFORD_GRAD_RATE_URL,
      ]),
    );
  });

  it("renders a non-chosen option's value with its own distinct href", () => {
    render(<DecisionView record={makeRecord()} />);
    // Stanford is NOT the chosen school, yet its valued evidence still links to
    // Stanford's own source, distinct from the chosen option's links.
    const stanfordNetPrice = screen.getByRole("link", { name: /21000/ });
    expect(stanfordNetPrice).toHaveAttribute("href", STANFORD_NET_PRICE_URL);
    expect(stanfordNetPrice.getAttribute("href")).not.toBe(
      BERKELEY_NET_PRICE_URL,
    );

    const stanfordGradRate = screen.getByRole("link", { name: /94%/ });
    expect(stanfordGradRate).toHaveAttribute("href", STANFORD_GRAD_RATE_URL);
  });

  it("renders a 'no data' affordance for null values, not a broken link or 'null'", () => {
    render(<DecisionView record={makeRecord()} />);
    // Both options carry a null-valued "Median earnings" item.
    const earningsRows = screen.getAllByText("Median earnings");
    expect(earningsRows.length).toBeGreaterThanOrEqual(2);

    for (const cell of earningsRows) {
      const earningsRow = cell.closest("tr");
      expect(earningsRow).not.toBeNull();
      const row = within(earningsRow as HTMLElement);
      expect(row.getByText(/no data/i)).toBeInTheDocument();
      // The value cell must not render the literal string "null".
      expect(row.queryByText("null")).not.toBeInTheDocument();
      // ...and there is no per-value link for a null value (only Verify).
      const valueLinksInRow = row
        .queryAllByRole("link")
        .filter((el) => !/verify/i.test(el.textContent ?? ""));
      expect(valueLinksInRow).toHaveLength(0);
    }
  });

  it("shows a Verify affordance per evidence row", () => {
    render(<DecisionView record={makeRecord()} />);
    // One Verify link per evidence row across both options (2 + 3 = 5).
    expect(screen.getAllByRole("link", { name: /verify/i }).length).toBe(5);
  });
});
