# Requirements — Decision Provenance Engine (POC)

**Status:** Reflects the implemented POC on branch `feat/decision-provenance-poc`.
**Scope:** A serverless AI agent that recommends a best-fit college and emits a
structured, independently verifiable `DecisionRecord`. The **product** is the
decision-provenance / verifiability layer; the U.S. Dept. of Education
[College Scorecard](https://collegescorecard.ed.gov) is the open-data substrate
that makes every cited fact hand-verifiable.

Each requirement has a stable ID. IDs are referenced by
[`user-stories.md`](./user-stories.md) and [`traceability-matrix.md`](./traceability-matrix.md).
Requirement statements describe the system **as built** unless explicitly marked
*Not yet implemented (future)*.

Related: [Design doc](../plans/2026-06-19-decision-provenance-poc-design.md) ·
[Data dictionary](./data-dictionary.md) · [Process flow](./process-flow.md)

---

## 1. Functional requirements

| ID | Requirement | Rationale |
|----|-------------|-----------|
| **FR-1** | The system shall accept a decision request via `POST /decisions` carrying a `question` with a `studentProfile` (`budgetUsd`, `intendedMajor`, `stateResidence`, `admissionRealism`) and a non-empty `candidateSchoolIds` list. | A decision needs an explicit, structured input so the resulting record is reproducible and auditable. |
| **FR-2** | The system shall reject a malformed or schema-invalid request with HTTP 400 and the validation issues, without invoking the agent or any downstream service. | Fail fast on bad input; never spend model/API calls on requests that cannot produce a valid record. |
| **FR-3** | The agent shall gather evidence for **every** candidate school by calling the `scorecard_lookup` tool once per `schoolId` before deciding. | A recommendation may not reason about a school it has not looked up; completeness of evidence is a precondition of a trustworthy decision. |
| **FR-4** | Each gathered evidence item shall carry its provenance: a `source` with `schoolId`, `scorecardField` (the exact API field path), and a `sourceUrl` deep link to the official College Scorecard page, plus an `asOf` vintage. | "Prove the *why*": a reviewer must be able to trace any cited number back to one official field and open the page that shows it. |
| **FR-5** | The system shall never fabricate a value. When the source has no value for a field — including the API's null-sentinels (`"NULL"`, `"PrivacySuppressed"`, `""`) — the evidence value shall be `null`. | A missing datum must never masquerade as a fact; suppressed/absent data is reported honestly, not guessed. |
| **FR-6** | The system shall report confidence as **two** numbers: `modelConfidence` (the model's self-report) and `dataCompleteness` (deterministic: required non-null fields present ÷ total required). | Trust is not pure vibes; a deterministic completeness score is auditable and independent of the model's self-assessment. |
| **FR-7** | The server shall always **recompute** `dataCompleteness` from the chosen option's evidence and never trust the value supplied by the model. | The model is not a trusted source of its own scorekeeping; the integrity-critical number is computed by code that can be tested. |
| **FR-8** | The system shall stamp server-owned fields — `decisionId` (UUID), `timestamp` (ISO-8601), and `evidenceSnapshotKey` — itself, ignoring any model-supplied values for them. | Identity and provenance metadata are the server's responsibility; the model supplies only its analysis. |
| **FR-9** | The agent's final output shall be validated against `DecisionRecordSchema` before acceptance; if validation fails, the system shall return the error to the model and retry exactly once, then throw. | Structured-output adherence is not guaranteed; a bounded retry recovers transient mistakes without looping. |
| **FR-10** | The system shall enforce the provenance invariant that `chosen.schoolId` is one of `options[].schoolId`. | The chosen school must be one the agent actually evaluated; a choice outside the option set is incoherent. |
| **FR-11** | The system shall freeze the raw per-school Scorecard API responses to an S3 evidence snapshot (`evidence/<decisionId>.json`) at decision time and record its key on the `DecisionRecord`. | Evidence as-of the decision must be preserved so a later re-verification can distinguish a source change from a hallucination. |
| **FR-12** | The system shall persist each validated `DecisionRecord` to DynamoDB keyed on `decisionId`, validating the record before write. | Decisions must be durable and retrievable; an invalid record is never persisted. |
| **FR-13** | The system shall retrieve a stored decision via `GET /decisions/{id}`, returning 200 with the record, 404 if absent, or 400 if the id is missing; the stored item is re-validated on read. | Retrieval is a first-class capability; re-validation on read surfaces any data corruption. |
| **FR-14** | The system shall provide an evidence-verification capability that re-fetches each cited value from the source and reports `{ ok, mismatches[], checked }`, flagging any cited value that does not match the source. | This is the headline guarantee — automated proof of zero hallucinated facts. |
| **FR-15** | On a downstream failure (Scorecard lookup or model invocation), the create endpoint shall return HTTP 502 with a message naming the failure, and shall not persist a partial record; the failure message shall not leak a stack trace. | Fail loudly and safely: no silent partial records, no internal detail disclosure. |
| **FR-16** | The React Viewer shall render the recommendation, both confidence numbers, and a per-option evidence table where every value links to its `source.sourceUrl`, with a per-row "Verify" affordance; `null` values show a "no data" affordance rather than a broken link. | One-click verification is the demo's headline moment — every cited number is a link to its official source. |

---

## 2. Non-functional requirements

| ID | Requirement | Rationale |
|----|-------------|-----------|
| **NFR-1 — Verifiability / auditability** | Every cited fact shall be independently re-verifiable against the live source by exact field path and deep link, with no reliance on the agent's word. | Verifiability is the product. The whole record is structured so a human or a test can reconstruct the *why*. |
| **NFR-2 — No-fabrication integrity** | The system shall guarantee, by automated test, that no evidence value differs from what the source reports; data gaps are `null`, never invented. | The central correctness claim must be provable, not asserted. |
| **NFR-3 — Confidence observability** | The system shall expose a deterministic, server-computed `dataCompleteness` alongside the model's self-confidence, so consumers can judge a decision's evidentiary footing. | A decision with low completeness should be visibly low-trust, independent of the model's optimism. |
| **NFR-4 — Security / least privilege** | Each Lambda shall hold only the IAM permissions it needs: create gets DynamoDB read-write, S3 put-only, `bedrock:InvokeModel` scoped to in-region foundation-model / inference-profile ARNs (never `bedrock:*`, never resource `*`), and SSM read on exactly its two parameters; get gets DynamoDB read only and no Bedrock. | Least-privilege limits blast radius and is the architecture's deliberate security signal. |
| **NFR-5 — Data protection** | The S3 evidence bucket shall block all public access, enforce TLS, use S3-managed encryption, and expire snapshots after 30 days; no PII beyond the supplied profile is stored, and secrets live in SSM (not in git). | Provenance artifacts are locked down and ephemeral; secrets never enter source control. |
| **NFR-6 — Cost (serverless, pay-per-request)** | The system shall be fully serverless with no idle cost: Lambda, DynamoDB on-demand (`PAY_PER_REQUEST`), Bedrock per-token, S3 per-object. | A POC should cost nothing at rest and scale to zero. |
| **NFR-7 — Testability** | All side effects (model invocation, Scorecard lookup, S3, DynamoDB, clock, UUID) shall be injected so domain and handler logic is unit-tested with fakes and never touches AWS or the network. | Dependency injection makes the integrity guarantees cheap and deterministic to test. |
| **NFR-8 — Reliability** | The orchestrator shall be stateless; decision writes shall be idempotent on `decisionId`; the snapshot key shall be deterministic so a re-run overwrites the same object. | Statelessness and idempotency make retries safe and durability the platform's job. |
| **NFR-9 — Operational excellence** | All infrastructure shall be defined as code (AWS CDK, TypeScript) and gated in CI by lint, tests, and `cdk synth`. | Repeatable, reviewable provisioning; no click-ops drift. |
| **NFR-10 — Portability of model config** | The Bedrock model id shall be read from `MODEL_ID` (env / SSM) and never hardcoded, supporting region-specific inference-profile ids. | Bedrock model/profile ids are region- and account-specific; config-driven wiring avoids brittle hardcoding. |
| **NFR-11 — Authentication / multi-tenancy** | *Not yet implemented (future).* The API is intentionally unauthenticated for the POC; production would add a JWT/Cognito authorizer plus throttling. | Out of scope for the POC; recorded so the gap is explicit, not accidental. |
| **NFR-12 — EU AI Act event reporting / export** | *Not yet implemented (future).* Compliance reporting/export for high-risk AI is out of scope. | The provenance layer is the foundation such reporting would build on; explicitly deferred. |

---

### Coverage note

FR-1 through FR-16 and NFR-1 through NFR-10 are implemented and traced to code and
tests in the [traceability matrix](./traceability-matrix.md). NFR-11 and NFR-12
are explicitly marked *future* and are not claimed as implemented.
