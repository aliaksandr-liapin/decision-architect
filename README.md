# Decision Architect — Decision Provenance Engine

> An AI agent that doesn't just make a decision — it produces a **structured, independently
> verifiable record of *why*.** Options weighed, evidence with exact sources, confidence, and
> rationale. Every cited fact links back to an official source you can check by hand.

**Demo domain:** college-fit recommendations powered by the open **U.S. Dept. of Education
[College Scorecard](https://collegescorecard.ed.gov/data/)** — chosen so every fact the agent
cites is verifiable in one click against an official `.gov` page.

> College choice is the *demo substrate*, not the product. The product is the **decision-provenance
> and verifiability layer** — the under-served slice next to enterprise AI audit tools (which log
> *what* an agent did; this proves the *why*). Forcing function: the EU AI Act reaches full
> enforcement on **2 Aug 2026**.

---

## Architecture

```
React Decision Viewer ──► API Gateway ──► Lambda (orchestrator)
                                              ├─► Amazon Bedrock (Claude)  tool-use: scorecard_lookup
                                              ├─► College Scorecard API    (open data)
                                              ├─► S3        (frozen evidence snapshot per decision)
                                              └─► DynamoDB  (DecisionRecords)
```

Fully serverless, Infrastructure-as-Code via **AWS CDK (TypeScript)**. See
[`docs/architecture/architecture.md`](docs/architecture/architecture.md) and the
[design doc](docs/plans/2026-06-19-decision-provenance-poc-design.md).

---

> ### 🏛️ Architect's note
> Serverless, pay-per-request, no idle cost. Least-privilege IAM per function, secrets in SSM,
> no PII stored. Design trade-offs are recorded as [ADRs](docs/architecture/adr/). Aligned to the
> AWS Well-Architected Framework (cost, security, reliability, operational excellence).

> ### 📋 Business Analyst's note
> Requirements, user stories with Given/When/Then acceptance criteria, a process flow, the
> `DecisionRecord` data dictionary, and a requirement→story→component→test **traceability matrix**
> live in [`docs/business-analysis/`](docs/business-analysis/).

---

## Quick start

> Implementation in progress — see the [design doc](docs/plans/2026-06-19-decision-provenance-poc-design.md)
> and the implementation plan in `docs/plans/`.

## Repository layout

| Path | Contents |
|---|---|
| `infra/` | AWS CDK (TypeScript) — all cloud infrastructure |
| `backend/` | Lambda handlers, Bedrock orchestration, Scorecard client |
| `frontend/` | React Decision Viewer |
| `docs/architecture/` | Architecture writeup, diagram, ADRs |
| `docs/business-analysis/` | BSA artifacts |
| `docs/plans/` | Design doc + implementation plan |
| `tests/` | Unit, integration, and evidence-verification tests |

## License

[MIT](LICENSE)
