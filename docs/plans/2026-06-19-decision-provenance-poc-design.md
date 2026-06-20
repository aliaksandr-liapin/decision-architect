# Decision Provenance Engine — POC Design

**Date:** 2026-06-19
**Status:** Approved (design phase)
**Demo domain:** College-fit recommendation via the U.S. Dept. of Education College Scorecard
**Author:** aliapin

---

## 1. Thesis (why this project exists)

As organizations and individuals delegate more decisions to autonomous AI agents,
a new problem emerges that is barely visible today: **nobody can reconstruct *why*
an AI made a given decision** — what evidence it used, what alternatives it weighed,
how confident it was, and whether that evidence was even true.

Today's adjacent products (Galileo, TruScreen, TierZero, Agentive) log **what an
agent did** — enterprise compliance/observability audit trails. The forcing function
is real and near: the **EU AI Act reaches full enforcement on 2 Aug 2026**, mandating
automatic event recording for high-risk AI.

This project occupies the under-served slice: **proving the *why* with externally
verifiable evidence.** Each decision the agent makes is captured as a structured
record where every cited fact links back to an official source a human can check by
hand.

> **Product = the decision-provenance / verifiability layer.**
> **College choice = the demo substrate**, chosen because every fact is open data
> and hand-verifiable on `collegescorecard.ed.gov`. It is *not* the product — the
> college-search space is commoditized (College Abacus, ScholarMatch, Google).

## 2. Goals & non-goals

**Goals**
- An AI agent makes a real decision (best-fit college for a student profile).
- It emits a structured, schema-valid `DecisionRecord`: options, evidence-with-sources,
  confidence, rationale.
- A reviewer can click any cited number and verify it against the official source.
- Zero hallucinated evidence — provable by an automated verification test.

**Non-goals (out of scope for the POC)**
- Multi-agent / agent-to-agent provenance trails
- EU AI Act compliance reporting/export
- Authentication, multi-tenancy
- Longitudinal "decision memory" graph and revisit workflow

## 3. The DecisionRecord (core data contract)

```jsonc
{
  "decisionId": "uuid",
  "timestamp": "ISO-8601",
  "question": {
    "studentProfile": { "budgetUsd": 30000, "intendedMajor": "Computer Science",
                         "stateResidence": "CA", "admissionRealism": "reach|match|safety" },
    "candidateSchoolIds": ["110635", "110653"]
  },
  "options": [
    {
      "schoolId": "110635",
      "schoolName": "University of California-Berkeley",
      "evidence": [
        { "field": "Annual net price",
          "value": 18234,
          "source": { "schoolId": "110635",
                      "scorecardField": "latest.cost.avg_net_price.public",
                      "sourceUrl": "https://collegescorecard.ed.gov/school/?110635" },
          "asOf": "2024" }
      ],
      "pros": ["..."], "cons": ["..."],
      "optionConfidence": 0.0
    }
  ],
  "chosen": { "schoolId": "110635", "rationale": "..." },
  "overallConfidence": {
    "modelConfidence": 0.0,        // Claude self-reported
    "dataCompleteness": 0.0        // deterministic: required fields present / total
  },
  "evidenceSnapshotKey": "s3://.../decisionId.json"   // frozen raw API responses
}
```

**Design principles**
- Every `evidence` item is traceable to one Scorecard field + a deep link.
- `value: null` when Scorecard has a gap — **never invent a number**; it lowers
  `dataCompleteness` and surfaces as a con.
- Confidence is *two* numbers: model self-report **and** a deterministic completeness
  score, so trust isn't pure vibes.

## 4. Architecture (AWS)

```
React Decision Viewer
        │  HTTPS
        ▼
   API Gateway ──► Lambda (orchestrator)
                        │
                        ├─► Amazon Bedrock (Claude Opus 4.8 / Sonnet 4.6)
                        │      tool-use: scorecard_lookup(schoolId, fields[])
                        │
                        ├─► College Scorecard API  (open data, api.data.gov)
                        │
                        ├─► S3   (frozen raw evidence snapshot per decision)
                        └─► DynamoDB  (DecisionRecords, key = decisionId)
```

**Flow**
1. User submits profile + candidate schools in the Viewer.
2. Orchestrator invokes Claude; Claude calls `scorecard_lookup` per school.
3. Raw API responses are snapshotted to S3 (evidence as-of decision time).
4. Claude emits a schema-forced `DecisionRecord` → stored in DynamoDB.
5. Viewer renders the recommendation with one-click deep links to each
   `collegescorecard.ed.gov` page for manual verification.

**YAGNI cuts (deliberate, documented in ADRs):**
- No Knowledge Base / OpenSearch — structured API calls are cleaner *and* more
  verifiable than RAG over prose.
- No Cognito — single API key for the POC.
- No Neptune — DynamoDB item links suffice at POC scale.

## 5. Verifiability mechanism (the differentiator)

Each evidence item carries `{ field, value, scorecardField, schoolId, sourceUrl, asOf }`.
The demo's headline moment: click any cited figure → land on the official page →
confirm it matches. This is "prove the *why*," not "log the *what*."

## 6. Error handling

| Case | Behavior |
|---|---|
| Missing Scorecard field | `value: null`, lower `dataCompleteness`, surface as con. Never fabricate. |
| API failure / timeout | Fail loudly, naming the school+field. No silent partial records. |
| Low confidence / tie | Record still emits, flagged "low confidence — manual review recommended." |

## 7. Testing strategy

- **Unit:** `DecisionRecord` schema validation; `dataCompleteness` math.
- **Integration:** `scorecard_lookup` against the live API for a known school.
- **Verification test (headline):** for a sample decision, assert every cited value
  equals what the Scorecard API returns for that school+field → proves zero
  hallucinated evidence.

## 8. Repository structure (portfolio-grade)

```
decision-architect/
├── README.md                 # hero: problem, diagram, Architect's note + BA's note, run guide
├── LICENSE                   # MIT
├── .github/workflows/ci.yml  # lint, test, build, cdk synth
├── docs/
│   ├── architecture/{architecture.md, diagram, adr/}
│   ├── business-analysis/{requirements, user-stories, process-flow, data-dictionary, traceability-matrix}
│   └── plans/                # this design doc + implementation plan
├── infra/                    # AWS CDK (TypeScript) — IaC
├── backend/                  # Lambda handlers, Bedrock orchestration, Scorecard client
├── frontend/                 # React Decision Viewer
└── tests/
```

## 9. Skills this repo is designed to signal (Senior BSA / AWS Architect, Amazon)

| Artifact | Signals |
|---|---|
| AWS CDK in `/infra` | AWS Architect — IaC, repeatable provisioning |
| `architecture.md` + diagram + ADRs | Architect — design reasoning, Well-Architected trade-offs |
| `docs/business-analysis/` | Senior BSA — requirements, user stories w/ acceptance criteria, data dictionary, traceability matrix |
| CI workflow + tests | Engineering / DevOps maturity |
| README hero | Communication — frames problem and role for a hiring manager |

## 10. Well-Architected notes (to expand in architecture.md)

- **Cost:** fully serverless, pay-per-request (Lambda + DynamoDB on-demand + Bedrock per-token). No idle cost.
- **Security:** least-privilege IAM per Lambda; secrets in SSM Parameter Store; no PII stored.
- **Reliability:** stateless orchestrator; DynamoDB managed durability; idempotent decision writes.
- **Operational excellence:** IaC via CDK, CI gate on `cdk synth` + tests.

## 11. Risks

- Bedrock structured-output adherence — mitigate with schema validation + retry.
- College Scorecard rate limits / field naming drift — mitigate with snapshotting + an integration test that pins known values.
- Scope creep toward a "college recommender" — guard the framing: the product is the provenance layer.
