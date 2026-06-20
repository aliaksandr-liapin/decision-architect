# Traceability Matrix — Decision Provenance Engine (POC)

Maps every requirement to the user story it satisfies, the component/file that
implements it, and a real test that verifies it. Requirement IDs come from
[`requirements.md`](./requirements.md); stories from
[`user-stories.md`](./user-stories.md). All paths and test names below exist in
the repository on branch `feat/decision-provenance-poc`.

Test names are quoted exactly as written in the `it(...)` / `describe(...)` blocks.

---

## Functional requirements

| Req | User story | Component / file | Verifying test (file › test) |
|-----|-----------|------------------|------------------------------|
| **FR-1** | US-2 | `backend/src/handlers/createDecision.ts` (`QuestionSchema` parse) | `handlers/createDecision.test.ts` › "runs the pipeline, sets the snapshot key before saving, and returns 201 with the record" |
| **FR-2** | US-2 | `backend/src/handlers/createDecision.ts`; `backend/src/domain/decisionRecord.ts` (`QuestionSchema`) | `handlers/createDecision.test.ts` › "returns 400 and calls no deps when the body is missing"; "returns 400 and calls no deps when the body is not valid JSON"; "returns 400 with zod issues when candidateSchoolIds is empty"; "returns 400 when admissionRealism is invalid" |
| **FR-3** | US-3 | `backend/src/agent/orchestrator.ts`; `backend/src/agent/prompt.ts` | `agent/orchestrator.test.ts` › "calls lookup once per requested schoolId"; `agent/prompt.test.ts` › "tells the model to look up every candidate before deciding" |
| **FR-4** | US-1 | `backend/src/domain/decisionRecord.ts` (`EvidenceSourceSchema`); `backend/src/scorecard/fields.ts` (`schoolUrl`) | `domain/decisionRecord.test.ts` › "rejects an item with a missing source"; `scorecard/fields.test.ts` › "builds the College Scorecard deep link for a school id" |
| **FR-5** | US-4 | `backend/src/scorecard/client.ts` (null-sentinel coercion) | `scorecard/client.test.ts` › "maps missing fields to null and does not throw on gaps"; "coerces string null-sentinels (PrivacySuppressed/NULL/empty) to null"; `domain/decisionRecord.test.ts` › "allows value: null (a data gap)" |
| **FR-6** | US-4 | `backend/src/domain/decisionRecord.ts` (`overallConfidence`); `backend/src/domain/confidence.ts` | `domain/decisionRecord.test.ts` › "accepts a fully valid record"; `domain/confidence.test.ts` › "returns 1.0 when all required fields are present and non-null" |
| **FR-7** | US-6 | `backend/src/agent/orchestrator.ts` (`finalizeDraft`); `backend/src/domain/confidence.ts` | `agent/orchestrator.test.ts` › "OVERWRITES the model's dataCompleteness with the recomputed value"; "recomputes dataCompleteness from the CHOSEN option's evidence (partial gaps)" |
| **FR-8** | US-7 | `backend/src/agent/orchestrator.ts` (`finalizeDraft` stamps id/timestamp/key) | `agent/orchestrator.test.ts` › "gathers evidence then returns a schema-valid record with server-set fields" |
| **FR-9** | US-8 | `backend/src/agent/orchestrator.ts` (validate + retry-once) | `agent/orchestrator.test.ts` › "retries once when the first submit is invalid, then returns the valid record"; "throws when submit_decision is invalid twice" |
| **FR-10** | US-3 | `backend/src/domain/decisionRecord.ts` (`.refine` invariant) | `domain/decisionRecord.test.ts` › "rejects a record whose chosen.schoolId is not among options[].schoolId" |
| **FR-11** | US-7 | `backend/src/store/snapshot.ts`; `backend/src/handlers/createDecision.ts` | `store/snapshot.test.ts` › "writes the raw evidence as pretty JSON to the deterministic key and returns it"; `handlers/createDecision.test.ts` › "runs the pipeline, sets the snapshot key before saving, and returns 201 with the record" |
| **FR-12** | US-5, US-8 | `backend/src/store/repository.ts` (`saveDecision`, validate-on-write) | `store/repository.test.ts` › "validates then writes a PutCommand with the correct table and item"; "throws on an invalid record and does NOT send a Put" |
| **FR-13** | US-5 | `backend/src/handlers/getDecision.ts`; `backend/src/store/repository.ts` (`getDecision`, validate-on-read) | `handlers/getDecision.test.ts` › "returns 200 with the record when found"; "returns 404 when the record is absent"; "returns 400 when the id path parameter is missing"; `store/repository.test.ts` › "throws when the stored item is corrupt" |
| **FR-14** | US-1 | `backend/src/domain/verifyEvidence.ts` | `domain/verifyEvidence.test.ts` › "passes when every cited value matches the source"; "flags a mismatch when a cited value is hallucinated" |
| **FR-15** | US-11 | `backend/src/handlers/createDecision.ts` (502, no leaked stack) | `handlers/createDecision.test.ts` › "returns 502 (not a leaked stack trace) when runDecision throws"; `scorecard/client.test.ts` › "rejects with an HTTP error message when the response is not ok" |
| **FR-16** | US-12 | `frontend/src/components/DecisionView.tsx` | `frontend/src/components/DecisionView.test.tsx` › "renders each evidence value as a link to the official Scorecard source"; "links EVERY evidence value across ALL options to its own source"; "renders both confidence numbers"; "renders a 'no data' affordance for null values, not a broken link or 'null'"; "shows a Verify affordance per evidence row" |
| **FR-1** | US-2 | `frontend/src/components/DecisionForm.tsx` (builds the structured `question` from user input) | `frontend/src/components/DecisionForm.test.tsx` › "submits a correctly-shaped question"; "does not submit when the candidate school list is empty" |

---

## Non-functional requirements

| Req | User story | Component / file | Verifying test (file › test) |
|-----|-----------|------------------|------------------------------|
| **NFR-1** | US-1, US-12 | `backend/src/domain/verifyEvidence.ts`; `frontend/src/components/DecisionView.tsx` | `domain/verifyEvidence.test.ts` › "passes when every cited value matches the source"; "keys the source fetch off evidence.source.schoolId, not the option id"; `frontend/src/components/DecisionView.test.tsx` › "links EVERY evidence value across ALL options to its own source" |
| **NFR-2** | US-1, US-6 | `backend/src/domain/verifyEvidence.ts` | `domain/verifyEvidence.test.ts` › "flags a mismatch when cited is non-null but the source has no value"; "treats a stringified number as matching the numeric actual" |
| **FR-14, NFR-1, NFR-2** *(headline e2e)* | US-1 | `tests/e2e/verification.test.ts` (real orchestrator → real verifier, round-trip) | `tests/e2e/verification.test.ts` › "e2e: zero hallucinated evidence" › "produces a schema-valid record whose every cited fact verifies against the source"; "NEGATIVE CONTROL (in-flight): a dishonest model fabricating a value through the real loop is caught"; "NEGATIVE CONTROL: tampering one cited value is caught as a mismatch" |
| **NFR-3** | US-4, US-6 | `backend/src/domain/confidence.ts`; `backend/src/agent/orchestrator.ts` | `domain/confidence.test.ts` › "counts null values as MISSING"; "returns 0.5 when half of the required fields are present" |
| **NFR-4** | US-9 | `infra/lib/decision-architect-stack.ts` (IAM grants) | `infra/test/stack.test.ts` › "grants bedrock:InvokeModel scoped — never bedrock:* and never resource '*'"; "never grants bedrock to the get-Lambda's role" |
| **NFR-5** | US-9 | `infra/lib/decision-architect-stack.ts` (S3 block-public / TLS / encryption / lifecycle; SSM) | `infra/test/stack.test.ts` › "locks down the evidence S3 bucket (all public access blocked)" |
| **NFR-6** | US-10 | `infra/lib/decision-architect-stack.ts` (`PAY_PER_REQUEST`) | `infra/test/stack.test.ts` › "creates a PAY_PER_REQUEST DynamoDB table keyed on decisionId" |
| **NFR-7** | US-2, US-8 | DI throughout: `createDecision.ts`, `getDecision.ts`, `orchestrator.ts`, `repository.ts`, `snapshot.ts` | `handlers/createDecision.test.ts` › "returns 400 and calls no deps when the body is missing" (deps are faked); `store/snapshot.test.ts` › "writes the raw evidence as pretty JSON to the deterministic key and returns it" (mocked S3) |
| **NFR-8** | US-7, US-11 | `backend/src/store/snapshot.ts` (deterministic key); `backend/src/handlers/createDecision.ts` | `store/snapshot.test.ts` › "uses the same deterministic key when re-run for the same decisionId" |
| **NFR-9** | US-10 | `infra/lib/decision-architect-stack.ts`; `.github/workflows/ci.yml` | `infra/test/stack.test.ts` › "creates exactly two application Lambda functions (Node 20)"; "creates two HTTP API routes (POST /decisions, GET /decisions/{id})" |
| **NFR-10** | US-10 | `backend/src/handlers/createDecision.ts` (`MODEL_ID` env); `backend/src/agent/bedrock.ts` | `agent/bedrock.test.ts` › "sends the modelId and a toolConfig built from the tool spec" |
| **NFR-11** *(future)* | US-F2 | — (intentionally unauthenticated POC; noted in stack) | *Not yet implemented — no test.* |
| **NFR-12** *(future)* | US-F3 | — (compliance export out of scope) | *Not yet implemented — no test.* |

---

## Supporting coverage (tool contract & live source)

These tests reinforce the requirements above by pinning the agent's tool contract
and the live data source:

- `agent/toolSpec.test.ts` › "does NOT require server-set fields
  (decisionId/timestamp/dataCompleteness/evidenceSnapshotKey)" — backs **FR-7/FR-8**.
- `agent/toolSpec.test.ts` › "requires schoolId in its input schema" — backs **FR-3**.
- `agent/prompt.test.ts` › "instructs the model never to invent or fabricate
  facts"; "requires null for missing data rather than a guess" — back **FR-5/NFR-2**.
- `scorecard/client.integration.test.ts` › "returns a sane shape for a stable
  school id" (opt-in, live API) — backs **FR-4/FR-14** by proving the field paths
  resolve against the real source.

---

## Coverage statement

Every implemented requirement (**FR-1 through FR-16** and **NFR-1 through
NFR-10**) traces to at least one implementing file and at least one existing,
named test. The two deferred items (**NFR-11, NFR-12**) are explicitly marked
*future* and carry no test by design.
