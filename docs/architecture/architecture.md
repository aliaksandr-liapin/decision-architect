# Architecture — Decision Provenance Engine (POC)

**Status:** POC, implemented
**Last updated:** 2026-06-19
**Related:** [design doc](../plans/2026-06-19-decision-provenance-poc-design.md) ·
[process flow](../business-analysis/process-flow.md) · [ADRs](./adr/)

---

## 1. Overview & context

### Thesis

As organizations delegate decisions to autonomous AI agents, a problem emerges that
today's tooling barely touches: **nobody can reconstruct *why* an agent decided what
it did** — what evidence it used, what alternatives it weighed, how confident it was,
and whether that evidence was even true. Adjacent products (enterprise AI
audit/observability) log **what an agent did**. This project occupies the
under-served slice: **proving the *why* with externally verifiable evidence.**

Every decision the agent makes is captured as a structured `DecisionRecord` in which
**every cited fact carries its source and a deep link a human can check by hand.** The
product is the **decision-provenance / verifiability layer**.

**College choice is the demo *substrate*, not the product.** It was chosen because the
U.S. Dept. of Education **College Scorecard** is open data where every fact is
independently verifiable on `collegescorecard.ed.gov`. The Scorecard is the
*verifiable substrate* that lets the provenance guarantee be proven, not asserted.

### Components and responsibilities

| Component | Implementation | Responsibility |
|---|---|---|
| **React Decision Viewer** | `frontend/` (SPA) | Collects a student profile + candidate schools, posts the decision, renders the result with one-click deep links to each official source for manual verification. |
| **HTTP API** | API Gateway HTTP API v2 (`infra/`) | Routes `POST /decisions` and `GET /decisions/{id}` to the two Lambdas. Unauthenticated for the POC. |
| **createDecision Lambda** | `backend/src/handlers/createDecision.ts` | Validates the request, drives the agent pipeline, snapshots evidence to S3, persists the record. Owns all write side effects. |
| **getDecision Lambda** | `backend/src/handlers/getDecision.ts` | Reads a record by `decisionId`, re-validates it on read, returns it. Read-only. |
| **Orchestrator** | `backend/src/agent/orchestrator.ts` | Provider-agnostic agent loop: drives the model's tool-use turns, runs each `scorecard_lookup`, finalizes the draft server-side, validates against the schema with a single retry. No AWS/network access — all side effects injected. |
| **Bedrock adapter** | `backend/src/agent/bedrock.ts` | The only module that imports the Bedrock SDK. Translates the normalized conversation to/from the **Converse API** and back into tool calls. |
| **Scorecard client** | `backend/src/scorecard/client.ts` | Fetches a school from the College Scorecard API, maps field paths to labeled evidence values, coerces the API's null-sentinels to `null` (never a fabricated number), fails loudly on HTTP/JSON errors. |
| **Snapshot writer** | `backend/src/store/snapshot.ts` | Freezes the raw per-school API responses to S3 at `evidence/<decisionId>.json` — the as-of-decision-time provenance artifact. |
| **Repository** | `backend/src/store/repository.ts` | Validate-on-write / validate-on-read access to the DynamoDB `decisions` table keyed on `decisionId`. |
| **Domain** | `backend/src/domain/*` | The `DecisionRecord` zod schema, the deterministic `dataCompleteness` calculation, and `verifyEvidence` — the hallucination guard. |
| **Bedrock (Claude)** | Amazon Bedrock, Converse API | The reasoning agent. Calls `scorecard_lookup` per school, then `submit_decision` with a structured draft. |
| **College Scorecard API** | `api.data.gov` (external) | The authoritative open-data source for every cited fact. |
| **S3 evidence bucket** | `infra/` | Stores the frozen raw evidence snapshots; locked down, encrypted, 30-day lifecycle. |
| **DynamoDB decisions table** | `infra/` | Durable store of `DecisionRecord`s, partition key `decisionId`, on-demand billing. |
| **SSM Parameter Store** | `infra/` | Runtime config (model id) and the Scorecard API key. |

---

## 2. Architecture diagram

```mermaid
flowchart TB
    Viewer["React Decision Viewer<br/>(browser SPA)"]
    Scorecard["College Scorecard API<br/>(api.data.gov — open data)"]

    subgraph AWS["AWS account / region — trust boundary"]
        API["API Gateway<br/>HTTP API v2<br/>(unauthenticated — POC)"]

        subgraph Create["createDecision Lambda (ARM64, Node 20)"]
            Orc["Orchestrator<br/>(agent loop + finalize + validate)"]
        end

        Get["getDecision Lambda<br/>(ARM64, Node 20 — read only)"]

        Bedrock["Amazon Bedrock<br/>(Claude via Converse API)<br/>tool: scorecard_lookup"]
        S3["S3 evidence bucket<br/>BLOCK_ALL · SSE · enforceSSL · 30-day expiry"]
        DDB["DynamoDB 'decisions'<br/>PK decisionId · PAY_PER_REQUEST"]
        SSM["SSM Parameter Store<br/>model-id · data-gov-api-key"]
    end

    Viewer -->|"POST /decisions"| API
    Viewer -->|"GET /decisions/&#123;id&#125;"| API
    API -->|invoke| Create
    API -->|invoke| Get

    Orc <-->|"InvokeModel (Converse)"| Bedrock
    Orc -->|"lookup per school"| Scorecard
    Create -->|"put snapshot (put-only)"| S3
    Create -->|"save (read+write)"| DDB
    Create -.->|"GetParameter (2 params)"| SSM
    Get -->|"read-only"| DDB

    Reviewer["Reviewer"]
    Reviewer -->|"GET /decisions/&#123;id&#125;"| API
    Reviewer -->|"open deep link / re-fetch & verify"| Scorecard
```

Solid arrows are runtime data flow; the dashed arrow is the defense-in-depth SSM read
grant (the POC also injects these values at synth time — see Security). The trust
boundary is the AWS account/region: Bedrock, S3, DynamoDB, and SSM are all reached
in-region; the only external dependency is the College Scorecard API.

---

## 3. Request lifecycle

The full step-by-step sequence — including every validation gate, the tool-use loop,
and the error/edge paths with their HTTP status codes — lives in
[process-flow.md](../business-analysis/process-flow.md) and is not duplicated here. In
brief:

1. **Submit & validate.** The Viewer posts a `question`. `createDecision` parses the
   JSON body and validates it with `QuestionSchema`; anything malformed returns **400**
   before any model or API call.
2. **Agent loop.** The orchestrator sends the conversation plus tool definitions to
   Bedrock. For each `scorecard_lookup` tool call it runs the lookup and feeds back a
   `tool_result`. The model must look up every candidate before deciding.
3. **Finalize server-side.** When the model calls `submit_decision`, the **server**
   stamps `decisionId` and `timestamp`, sets the snapshot key, and **recomputes**
   `dataCompleteness` — it never trusts the model's number. The candidate is validated
   against `DecisionRecordSchema`; on failure the zod issues are returned to the model
   and it is retried exactly once.
4. **Snapshot, then persist.** The raw per-school responses are frozen to S3 at
   `evidence/<decisionId>.json`; the key is set on the record, which is validated again
   and written to DynamoDB. Success returns **201** with the record.
5. **Retrieve & verify.** A Reviewer fetches the record (re-validated on read) and
   verifies any cited value against the live source — by opening the deep link or
   running `verifyEvidence`.

---

## 4. AWS Well-Architected Framework

Each pillar is grounded in resources and code that exist in this repository.

### 4.1 Operational Excellence

- **Infrastructure as Code (AWS CDK / TypeScript).** The entire stack —
  `infra/lib/decision-architect-stack.ts` — is declarative, reviewable, and
  reproducible. The IaC choice is recorded in [ADR-0001](./adr/0001-use-aws-cdk-typescript.md).
- **CI gate.** `.github/workflows/ci.yml` runs **lint → typecheck (backend, frontend,
  infra) → test → `cdk synth`** on every push and PR. A broken stack or a failing test
  cannot merge. There is intentionally **no deploy step** (build is kept separate from
  deploy; the POC carries no AWS credentials in CI).
- **The `DecisionRecord` is itself the audit artifact.** Every decision emits a
  structured, schema-valid record — options, evidence-with-sources, two confidence
  numbers, rationale — plus a frozen S3 evidence snapshot. Operations is not bolted on;
  the system's primary output *is* an audit trail.
- **Errors are observable and safe.** Downstream failures return a short, named message
  (e.g. `Scorecard lookup failed for <id>: ...`) and an HTTP 502; stack traces are never
  leaked to the caller (`createDecision.ts`).

### 4.2 Security

Least-privilege IAM is the headline signal. The exact grants in the stack:

| Principal | Grant | Scope |
|---|---|---|
| createDecision Lambda | DynamoDB read **+ write** | the one `decisions` table |
| createDecision Lambda | S3 **put only** (`grantPut`) | the one evidence bucket — never read/list |
| createDecision Lambda | `bedrock:InvokeModel` **only** | `foundation-model/*` and `inference-profile/*` **in this region** — not `bedrock:*`, not resource `*` |
| createDecision Lambda | SSM `GetParameter` | exactly the **two** parameter ARNs (`grantRead`) |
| getDecision Lambda | DynamoDB **read only** | the one `decisions` table — and nothing else |

- **Bedrock scoping.** The action is pinned to exactly `bedrock:InvokeModel` (the
  Converse action) and resources are the region's foundation-model and
  inference-profile ARNs. The model segment is wildcarded because `MODEL_ID` is
  config-driven (an inference profile id varies by region), while the action and region
  stay tight — never a blanket service or `*` resource.
- **S3 lockdown.** The evidence bucket is `BlockPublicAccess.BLOCK_ALL`, S3-managed
  encryption, `enforceSSL: true` (TLS-only), with a **30-day expiry** lifecycle rule.
  Evidence snapshots are ephemeral provenance artifacts.
- **No PII stored.** Inputs are an anonymous student *profile* (budget, intended major,
  state of residence, admission realism) and public `schoolId`s. No names, emails, or
  identifiers are persisted. The data is U.S. open data; no customer personal data flows
  through the system.
- **Secrets via SSM — with a stated gap.** Config (model id) and the Scorecard API key
  are SSM parameters. **Not yet implemented / production gap:** for the POC both are
  plain `String` parameters with placeholder values, because CloudFormation/CDK cannot
  create an SSM `SecureString` directly. **Production must** store the key as an SSM
  `SecureString` or in AWS Secrets Manager and have the Lambda fetch it **at runtime**,
  rather than injecting it into the function environment at synth time. The parameter
  names are stable so a real secret can be provisioned out-of-band and the Lambda
  re-pointed; the defense-in-depth `GetParameter` grant for a runtime fetch is already
  in place.
- **Unauthenticated POC API → prod authorizer.** The HTTP API is intentionally open for
  the POC. **Production would** add a JWT/Cognito authorizer plus throttling and a usage
  plan.

### 4.3 Reliability

- **Stateless Lambdas.** Both functions hold no session state; AWS clients are
  constructed lazily on first invocation (importing a handler never reaches AWS), and
  scale horizontally without coordination.
- **Managed durability.** DynamoDB provides the record's durable, replicated store; the
  S3 snapshot is a second, independent durable copy of the raw evidence.
- **Validate on write *and* read.** The repository runs `DecisionRecordSchema.parse`
  before every write (an invalid record is never persisted) and again on read (so
  corrupt or drifted stored data surfaces immediately rather than reaching the client).
- **Retry-once on invalid model output.** If `submit_decision` fails schema validation,
  the orchestrator returns the zod issues to the model and retries **exactly once**;
  a second failure throws rather than persisting a malformed record.
- **Fail-loud on lookup errors.** A Scorecard HTTP/network/JSON failure throws an error
  named with the school id; the pipeline surfaces it as a 502 and **no partial record is
  persisted**. Critically, `verifyEvidence` is **fail-closed**: a fetch error during
  verification propagates rather than being swallowed as a "data gap," so a hallucination
  can never slip through as `ok`.
- **Data gaps are honest, not invented.** Absent fields and the API's null-sentinels
  (`"NULL"`, `"PrivacySuppressed"`, `""`) become `null`, which lowers `dataCompleteness`
  and surfaces as a con — a missing datum never masquerades as a fact.

### 4.4 Performance Efficiency

- **Serverless autoscale.** API Gateway + Lambda scale to demand with no provisioned
  capacity to size or tune.
- **ARM64 + bundled Lambdas.** Both functions run on `ARM_64` (Graviton — better
  price/performance) and are esbuild-bundled (`NodejsFunction`) with the AWS SDK v3 kept
  external (the Node 20 runtime ships it), minified, tree-shaken, to keep the artifact
  and cold start small.
- **DynamoDB on-demand.** Single-key `GetItem`/`PutItem` by `decisionId` — the access
  pattern DynamoDB serves at single-digit-millisecond latency. On-demand capacity tracks
  traffic automatically.
- **Single fetch per school.** `verifyEvidence` deduplicates by `schoolId` and fetches
  each distinct school's actual values **at most once** (in parallel via `Promise.all`),
  regardless of how many evidence items cite it.

### 4.5 Cost Optimization

- **Pay-per-request everywhere.** Lambda (per-invocation), DynamoDB (`PAY_PER_REQUEST`),
  API Gateway (per-request), and Bedrock (per-token) all bill on usage.
- **No idle cost.** Nothing runs between requests — there are no servers, no provisioned
  throughput, and no always-on components to pay for when the system is quiet.
- **S3 lifecycle expiry.** Evidence snapshots auto-expire after 30 days, so storage cost
  does not accumulate unbounded for ephemeral POC artifacts.

---

## 5. The verifiability mechanism (the differentiator)

Verifiability is treated as a first-class architectural property, enforced at four
distinct points rather than as a single feature:

1. **Provenance is structural, not optional.** Every evidence item carries
   `{ field, value, source: { schoolId, scorecardField, sourceUrl }, asOf }`. The
   schema cannot be satisfied without a source for each cited value — a number with no
   provenance is not representable.
2. **Gaps are honest.** A missing source value is recorded as `null`, never invented;
   it lowers `dataCompleteness` and surfaces as a con. (`scorecard/client.ts`.)
3. **Completeness is computed by the server, not claimed by the model.**
   `dataCompleteness` is always recomputed from the chosen option's evidence in
   `finalizeDraft` — the model only ever supplies its self-reported `modelConfidence`.
   Trust is two numbers (model self-report **and** a deterministic completeness score),
   not vibes.
4. **Evidence is re-checkable against ground truth.** `verifyEvidence`
   (`domain/verifyEvidence.ts`) re-fetches each cited school's *actual* current values
   and compares them to what the record claims, returning `{ ok, mismatches[], checked }`.
   This is the automated guarantee of **zero hallucinated evidence** — and it is
   fail-closed, so a fetch failure can never be misread as a pass.

The headline demo moment: a Reviewer clicks any cited figure, lands on the official
`collegescorecard.ed.gov` page, and confirms it matches. This is "prove the *why*," not
"log the *what*."

---

## 6. Limitations & out of scope (POC)

Stated plainly, as a senior engineer would:

- **No authentication / authorization.** The HTTP API is open. Production needs a
  JWT/Cognito authorizer, throttling, and a usage plan.
- **No multi-tenancy.** There is no tenant model, no per-tenant isolation, and no data
  partitioning beyond a single `decisions` table.
- **SSM `SecureString` gap (not yet implemented).** The Scorecard API key is a plain
  SSM `String` placeholder injected at synth time. Production must move it to an SSM
  `SecureString` or Secrets Manager and fetch it at runtime. This is the most important
  hardening item before any real use.
- **No EU AI Act compliance export.** The forcing function (EU AI Act, full enforcement
  2 Aug 2026) motivates the thesis, but compliance reporting/export is not built.
- **No multi-agent / agent-to-agent provenance trails.**
- **No longitudinal "decision memory."** There is no cross-decision graph or revisit
  workflow today — see [ADR-0002](./adr/0002-dynamodb-over-neptune.md) for the storage
  trade-off and the trigger that would justify a graph database later.
- **Grounding is limited to the Scorecard fields wired in** (`scorecard/fields.ts`): net
  price, graduation rate, admission rate, median earnings, and school name. Broadening
  the substrate is additive, not architectural.
