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

### Prerequisites

- **Node 20** (see [`.nvmrc`](.nvmrc); run `nvm use`) and **npm**.
- For deploy only: an **AWS account + credentials**, a free **`DATA_GOV_API_KEY`**
  (get one at [api.data.gov](https://api.data.gov/signup/)), and a Bedrock-enabled
  **`MODEL_ID`** (the exact Claude model / inference-profile id is region-specific —
  confirm it before use; many regions need the `us.anthropic.…` cross-region form).

### Local dev / test

```bash
npm ci          # install all workspaces (backend, frontend, infra)
npm test        # vitest: 94 passing / 1 skipped across node + jsdom projects
npm run lint    # eslint across the monorepo
```

`npm test` includes the headline end-to-end proof
[`tests/e2e/verification.test.ts`](tests/e2e/verification.test.ts): it wires the real
orchestrator to the real evidence verifier and asserts every cited fact round-trips
to its source — with a negative control proving a tampered citation is caught. (The 1
skipped test is a live College Scorecard integration test, gated on a network/API key.)

Per-workspace typechecks (also run in CI) — there is no project-wide `tsc`:

```bash
npx tsc -p backend/tsconfig.json --noEmit
npx tsc -p frontend/tsconfig.json --noEmit
npx tsc -p infra/tsconfig.json --noEmit
npx tsc -p tests/tsconfig.json --noEmit   # typechecks the cross-cutting e2e tests
```

> **`npm audit` note:** the 6 findings are confined to dev/build tooling
> (vite/vitest/esbuild) plus the `uuid` package, none of which reach the deployed
> Lambda runtime — the handlers use Node-20's built-in `node:crypto`
> `randomUUID()` (the `uuid` dep is unused at runtime) and the AWS SDK is
> Node-20-provided and externalized from the bundle.

Run the frontend Decision Viewer dev server, pointing it at an API base URL:

```bash
VITE_API_URL=http://localhost:3000 npm run -w @decision-architect/frontend dev
```

### Deploy (POC)

The stack reads two SSM parameters. Set them first (replace the placeholders):

```bash
aws ssm put-parameter --name /decision-architect/model-id \
  --type String --overwrite --value "anthropic.claude-opus-4-8"   # your Bedrock model id
aws ssm put-parameter --name /decision-architect/data-gov-api-key \
  --type String --overwrite --value "<your-data-gov-api-key>"
```

> **Security note:** in this POC the data.gov API key is stored as a plain `String`
> parameter (a placeholder). Production should use a `SecureString` parameter or
> AWS Secrets Manager instead.

Then synth/deploy with the CDK:

```bash
cd infra && npx cdk deploy
```

The stack emits an **`ApiUrl`** CfnOutput — that HTTP API base is the value to use for
the frontend's `VITE_API_URL`.

### How the verifiability guarantee is proven

The product's central claim — *zero hallucinated evidence* — is proven end-to-end by
[`tests/e2e/verification.test.ts`](tests/e2e/verification.test.ts), which runs the real
pipeline and then re-fetches each cited fact's source. The guard itself lives in
[`backend/src/domain/verifyEvidence.ts`](backend/src/domain/verifyEvidence.ts):
`verifyEvidence(record, fetchActual)` re-fetches every cited value and returns
`ok: false` with the offending field the moment a citation diverges from its source.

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
