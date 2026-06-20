# Decision Provenance Engine — Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Build a serverless POC where an AI agent recommends a best-fit college and emits a structured, independently verifiable `DecisionRecord` (options, evidence-with-sources, confidence, rationale), demoed on the open College Scorecard data.

**Architecture:** TypeScript monorepo (npm workspaces). A Lambda orchestrator calls Amazon Bedrock (Claude) with a `scorecard_lookup` tool; raw API responses are frozen to S3 and the validated `DecisionRecord` is stored in DynamoDB. A React Viewer renders the decision with one-click deep links to official sources. All infra is AWS CDK (TypeScript).

**Tech Stack:** Node.js 20, TypeScript, Vitest (tests), Zod (schema + runtime validation), AWS SDK v3, Amazon Bedrock Runtime, AWS CDK v2, React + Vite.

---

## Conventions for the executor

- **Each task is TDD:** write the failing test → run it (confirm it fails) → minimal implementation → run (confirm pass) → commit.
- **Commit messages:** Conventional Commits (`feat:`, `test:`, `chore:`, `docs:`, `ci:`). End each with the `Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>` trailer.
- **Exact model ID:** Bedrock model IDs are region/profile-specific. Do **not** hardcode. Read it from `MODEL_ID` env var. Confirm the exact current Bedrock inference-profile ID for Claude (e.g. Sonnet 4.6 / Opus 4.8) using the **claude-api** skill before wiring Task 9. Default value in `.env.example` only.
- **No secrets in git.** `DATA_GOV_API_KEY` and `MODEL_ID` come from env locally and SSM Parameter Store in AWS.

---

## Phase 0 — Tooling bootstrap

### Task 0.1: Root workspace + TypeScript + Vitest

**Files:**
- Create: `package.json` (root), `tsconfig.base.json`, `vitest.config.ts`, `.nvmrc`, `.env.example`
- Create: `backend/package.json`, `backend/tsconfig.json`

**Step 1: Root `package.json`**
```json
{
  "name": "decision-architect",
  "private": true,
  "workspaces": ["backend", "frontend", "infra"],
  "scripts": {
    "test": "vitest run",
    "lint": "eslint . --ext .ts,.tsx",
    "build": "npm run -ws --if-present build"
  },
  "devDependencies": {
    "typescript": "^5.5.0",
    "vitest": "^2.0.0",
    "eslint": "^9.0.0",
    "@typescript-eslint/parser": "^8.0.0",
    "@typescript-eslint/eslint-plugin": "^8.0.0"
  }
}
```

**Step 2: `tsconfig.base.json`**
```json
{
  "compilerOptions": {
    "target": "ES2022", "module": "ES2022", "moduleResolution": "Bundler",
    "strict": true, "esModuleInterop": true, "skipLibCheck": true,
    "declaration": true, "resolveJsonModule": true
  }
}
```

**Step 3: `vitest.config.ts`**
```ts
import { defineConfig } from "vitest/config";
export default defineConfig({
  test: { globals: true, environment: "node", include: ["**/*.test.ts"] },
});
```

**Step 4:** `.nvmrc` → `20`. `backend/tsconfig.json` extends base. `backend/package.json` with deps: `zod`, `@aws-sdk/client-dynamodb`, `@aws-sdk/lib-dynamodb`, `@aws-sdk/client-s3`, `@aws-sdk/client-bedrock-runtime`, `uuid`.

**Step 5:** `npm install`. Verify `npx vitest run` exits cleanly (no tests yet → "no test files").

**Step 6: Commit**
```bash
git add -A && git commit -m "chore: bootstrap TypeScript monorepo with Vitest"
```

---

## Phase 1 — Core domain: the DecisionRecord (the heart)

### Task 1.1: DecisionRecord schema (Zod)

**Files:**
- Create: `backend/src/domain/decisionRecord.ts`
- Test: `backend/src/domain/decisionRecord.test.ts`

**Step 1: Failing test**
```ts
import { describe, it, expect } from "vitest";
import { DecisionRecordSchema, EvidenceItemSchema } from "./decisionRecord";

describe("DecisionRecord schema", () => {
  it("accepts a valid evidence item with a source", () => {
    const ok = EvidenceItemSchema.safeParse({
      field: "Annual net price", value: 18234,
      source: { schoolId: "110635", scorecardField: "latest.cost.avg_net_price.public",
                sourceUrl: "https://collegescorecard.ed.gov/school/?110635" },
      asOf: "2024",
    });
    expect(ok.success).toBe(true);
  });

  it("allows null value (data gap) but never a missing source", () => {
    const nullVal = EvidenceItemSchema.safeParse({
      field: "Median earnings", value: null,
      source: { schoolId: "1", scorecardField: "x", sourceUrl: "https://x" }, asOf: "2024",
    });
    expect(nullVal.success).toBe(true);
    const noSource = EvidenceItemSchema.safeParse({ field: "x", value: 1, asOf: "2024" });
    expect(noSource.success).toBe(false);
  });

  it("rejects a DecisionRecord whose chosen.schoolId is not among options", () => {
    const bad = DecisionRecordSchema.safeParse(makeRecord({ chosenSchoolId: "999" }));
    expect(bad.success).toBe(false);
  });
});

function makeRecord(o: { chosenSchoolId: string }) { /* helper building a minimal valid-shape record with options [110635] */ }
```

**Step 2:** Run `npx vitest run decisionRecord` → FAIL (module not found).

**Step 3: Implement**
```ts
import { z } from "zod";

export const EvidenceSourceSchema = z.object({
  schoolId: z.string(),
  scorecardField: z.string(),
  sourceUrl: z.string().url(),
});

export const EvidenceItemSchema = z.object({
  field: z.string(),
  value: z.union([z.number(), z.string(), z.null()]),
  source: EvidenceSourceSchema,
  asOf: z.string(),
});

export const OptionSchema = z.object({
  schoolId: z.string(),
  schoolName: z.string(),
  evidence: z.array(EvidenceItemSchema),
  pros: z.array(z.string()),
  cons: z.array(z.string()),
  optionConfidence: z.number().min(0).max(1),
});

export const DecisionRecordSchema = z.object({
  decisionId: z.string().uuid(),
  timestamp: z.string().datetime(),
  question: z.object({
    studentProfile: z.object({
      budgetUsd: z.number().nonnegative(),
      intendedMajor: z.string(),
      stateResidence: z.string(),
      admissionRealism: z.enum(["reach", "match", "safety"]),
    }),
    candidateSchoolIds: z.array(z.string()).min(1),
  }),
  options: z.array(OptionSchema).min(1),
  chosen: z.object({ schoolId: z.string(), rationale: z.string() }),
  overallConfidence: z.object({
    modelConfidence: z.number().min(0).max(1),
    dataCompleteness: z.number().min(0).max(1),
  }),
  evidenceSnapshotKey: z.string(),
}).refine(
  (r) => r.options.some((o) => o.schoolId === r.chosen.schoolId),
  { message: "chosen.schoolId must match one of options[].schoolId", path: ["chosen", "schoolId"] },
);

export type DecisionRecord = z.infer<typeof DecisionRecordSchema>;
export type EvidenceItem = z.infer<typeof EvidenceItemSchema>;
```

**Step 4:** Run → PASS. **Step 5:** Commit `feat: add DecisionRecord domain schema with provenance invariants`.

### Task 1.2: Deterministic data-completeness score

**Files:** Create `backend/src/domain/confidence.ts`; Test `backend/src/domain/confidence.test.ts`

**Step 1: Failing test**
```ts
import { computeDataCompleteness } from "./confidence";
const REQUIRED = ["netPrice", "gradRate", "admissionRate", "medianEarnings"];

it("is 1.0 when all required fields present and non-null", () => {
  expect(computeDataCompleteness(
    [{ field: "netPrice", value: 1 }, { field: "gradRate", value: 0.9 },
     { field: "admissionRate", value: 0.2 }, { field: "medianEarnings", value: 70000 }],
    REQUIRED)).toBe(1);
});
it("counts null values as missing", () => {
  expect(computeDataCompleteness([{ field: "netPrice", value: null }], REQUIRED)).toBe(0);
});
it("is 0.5 when half present", () => {
  expect(computeDataCompleteness(
    [{ field: "netPrice", value: 1 }, { field: "gradRate", value: 0.9 }], REQUIRED)).toBe(0.5);
});
```

**Step 2:** Run → FAIL. **Step 3: Implement**
```ts
export function computeDataCompleteness(
  evidence: { field: string; value: number | string | null }[],
  requiredFields: string[],
): number {
  const present = new Set(evidence.filter((e) => e.value !== null && e.value !== undefined).map((e) => e.field));
  const hit = requiredFields.filter((f) => present.has(f)).length;
  return requiredFields.length === 0 ? 1 : hit / requiredFields.length;
}
```
**Step 4:** Run → PASS. **Step 5:** Commit `feat: add deterministic data-completeness scoring`.

---

## Phase 2 — College Scorecard client (the verifiable source)

### Task 2.1: Field mapping + deep-link builder

**Files:** Create `backend/src/scorecard/fields.ts`; Test `backend/src/scorecard/fields.test.ts`

Define the canonical field map (human label → Scorecard API field path) and `schoolUrl(id)`:
```ts
export const SCORECARD_FIELDS = {
  netPrice: "latest.cost.avg_net_price.public",
  gradRate: "latest.completion.completion_rate_4yr_150nt",
  admissionRate: "latest.admissions.admission_rate.overall",
  medianEarnings: "latest.earnings.10_yrs_after_entry.median",
  schoolName: "school.name",
} as const;
export const REQUIRED_FIELDS = ["netPrice", "gradRate", "admissionRate", "medianEarnings"] as const;
export const schoolUrl = (id: string) => `https://collegescorecard.ed.gov/school/?${id}`;
```
Test: asserts `schoolUrl("110635")` and that `REQUIRED_FIELDS` are all keys of `SCORECARD_FIELDS`. Commit `feat: add Scorecard field map and deep-link builder`.

### Task 2.2: `scorecardLookup` client (unit, mocked fetch)

**Files:** Create `backend/src/scorecard/client.ts`; Test `backend/src/scorecard/client.test.ts`

**Step 1: Failing test** — mock `global.fetch`; assert the client requests the right URL (`/v1/schools?id=...&fields=...&api_key=...`), returns `{ schoolId, fields: {netPrice, ...}, raw }`, and maps absent API values to `null`.
```ts
import { vi, it, expect, beforeEach } from "vitest";
import { scorecardLookup } from "./client";

beforeEach(() => { vi.restoreAllMocks(); });

it("maps API response into labeled fields and preserves raw", async () => {
  const apiBody = { results: [{ "latest.cost.avg_net_price.public": 18234,
    "latest.completion.completion_rate_4yr_150nt": 0.93,
    "latest.admissions.admission_rate.overall": 0.11,
    "latest.earnings.10_yrs_after_entry.median": 112000, "school.name": "UC Berkeley" }] };
  global.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => apiBody }) as any;
  const out = await scorecardLookup("110635", { apiKey: "k" });
  expect(out.fields.netPrice).toBe(18234);
  expect(out.fields.schoolName).toBe("UC Berkeley");
  expect(out.raw).toEqual(apiBody.results[0]);
});

it("returns null for missing fields, never throws on gaps", async () => {
  global.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ results: [{ "school.name": "X" }] }) }) as any;
  const out = await scorecardLookup("1", { apiKey: "k" });
  expect(out.fields.netPrice).toBeNull();
});

it("throws a labeled error on HTTP failure", async () => {
  global.fetch = vi.fn().mockResolvedValue({ ok: false, status: 500 }) as any;
  await expect(scorecardLookup("1", { apiKey: "k" })).rejects.toThrow(/scorecard.*500/i);
});
```
**Step 3: Implement** `scorecardLookup` building the URL from `SCORECARD_FIELDS`, calling `fetch`, throwing `Error("Scorecard lookup failed for 1: HTTP 500")` on `!ok`, mapping each field to its value or `null`, returning `{ schoolId, fields, raw }`.
Commit `feat: add Scorecard lookup client with gap-safe field mapping`.

### Task 2.3: Live integration test (pinned, opt-in)

**Files:** Test `backend/src/scorecard/client.integration.test.ts` (skipped unless `DATA_GOV_API_KEY` set).
Calls the real API for a stable school id and asserts a sane shape (e.g. `netPrice` is a number or null, `schoolName` non-empty). This is the proof the field paths are correct. Commit `test: add opt-in live Scorecard integration test`.

---

## Phase 3 — Evidence verification (the headline guarantee)

### Task 3.1: `verifyEvidence` — no hallucinated facts

**Files:** Create `backend/src/domain/verifyEvidence.ts`; Test `...verifyEvidence.test.ts`

Given a `DecisionRecord` and a function to re-fetch source values, assert every evidence `value` equals the live Scorecard value for that `scorecardField`. Returns `{ ok: boolean, mismatches: [...] }`.

**Step 1: Failing test**
```ts
import { verifyEvidence } from "./verifyEvidence";
it("passes when every cited value matches the source", async () => {
  const record = recordWith([{ scorecardField: "f1", value: 100 }]);
  const res = await verifyEvidence(record, async () => ({ f1: 100 }));
  expect(res.ok).toBe(true);
});
it("flags a mismatch (hallucinated value)", async () => {
  const record = recordWith([{ scorecardField: "f1", value: 999 }]);
  const res = await verifyEvidence(record, async () => ({ f1: 100 }));
  expect(res.ok).toBe(false);
  expect(res.mismatches[0]).toMatchObject({ scorecardField: "f1", cited: 999, actual: 100 });
});
```
Implement: iterate options→evidence, group by schoolId, fetch actual values via injected fn, compare (treat `null===null` as match). Commit `feat: add evidence verification guarding against hallucinated facts`.

> This module powers both the runtime guard and the **headline test** in Task 12.

---

## Phase 4 — Bedrock orchestration

### Task 4.1: Tool schema + system prompt (pure, unit-testable)

**Files:** Create `backend/src/agent/toolSpec.ts`, `backend/src/agent/prompt.ts`; Tests alongside.
- `toolSpec.ts`: the Bedrock tool-use definition for `scorecard_lookup` (input: `schoolId`) and the forced output contract referencing `DecisionRecordSchema` fields.
- `prompt.ts`: `buildSystemPrompt()` — instructs Claude to (a) call `scorecard_lookup` for every candidate, (b) cite each fact with its `scorecardField` + `sourceUrl`, (c) emit `value: null` for gaps and never invent numbers, (d) produce a `DecisionRecord`-shaped object.
- Tests assert the prompt contains the non-fabrication rule and the tool name; assert `toolSpec` input schema requires `schoolId`.
Commit `feat: add agent tool spec and system prompt`.

### Task 4.2: Orchestrator (Bedrock client injected)

**Files:** Create `backend/src/agent/orchestrator.ts`; Test `...orchestrator.test.ts`

`runDecision(question, deps)` where `deps = { invokeModel, lookup, now, uuid }` (all injected for testing).
Loop: send messages to `invokeModel`; when the model returns a `tool_use` for `scorecard_lookup`, call `deps.lookup(schoolId)`, append a `tool_result`, continue; when the model returns the final structured object, parse it, attach `decisionId`/`timestamp`, compute `dataCompleteness` from evidence, and **validate with `DecisionRecordSchema`** (throw on invalid → retry once).

**Step 1: Failing test** — fake `invokeModel` returns a scripted tool_use then a final record; fake `lookup` returns known fields. Assert the returned record passes `DecisionRecordSchema`, `chosen.schoolId` is among options, and `dataCompleteness` is computed (not trusted from the model).
Implement minimally to pass. Commit `feat: add Bedrock orchestration loop with schema-validated output`.

---

## Phase 5 — Persistence

### Task 5.1: S3 evidence snapshot writer
**Files:** `backend/src/store/snapshot.ts` + test (mock S3 client via `aws-sdk-client-mock`). `putSnapshot(decisionId, rawById)` → writes JSON to `evidence/${decisionId}.json`, returns the key. Test asserts key + body. Commit.

### Task 5.2: DynamoDB DecisionRecord repository
**Files:** `backend/src/store/repository.ts` + test (mock DynamoDBDocument). `saveDecision(record)` and `getDecision(id)`. Test asserts round-trip marshalling and that `saveDecision` validates with the schema before writing. Commit.

---

## Phase 6 — API handler (wires the core together)

### Task 6.1: `POST /decisions` Lambda handler
**Files:** `backend/src/handlers/createDecision.ts` + test.
Parse/validate body (`question`) with Zod → build `deps` from real clients → `runDecision` → `putSnapshot` → set `evidenceSnapshotKey` → `saveDecision` → return 201 with the record. On Scorecard/Bedrock failure return 502 with the failing school+field; on bad input 400. Test with all deps mocked. Commit.

### Task 6.2: `GET /decisions/{id}` Lambda handler
**Files:** `backend/src/handlers/getDecision.ts` + test. 200 with record / 404. Commit.

---

## Phase 7 — Infrastructure (AWS CDK)

### Task 7.1: CDK app + stack
**Files:** `infra/package.json` (`aws-cdk-lib`, `constructs`), `infra/bin/app.ts`, `infra/lib/decision-architect-stack.ts`, `infra/cdk.json`.
Provision: DynamoDB table (`decisionId` PK, on-demand), S3 bucket (block public access, lifecycle expire snapshots after 30d), two `NodejsFunction`s (create/get) with **least-privilege** grants (`table.grantReadWriteData`, `bucket.grantPut`, and a scoped `bedrock:InvokeModel` policy), `MODEL_ID` + `DATA_GOV_API_KEY` from SSM via `StringParameter`, and an HTTP API (API Gateway v2) routing `POST /decisions` and `GET /decisions/{id}`.

### Task 7.2: Infra test (CDK assertions)
**Files:** `infra/test/stack.test.ts` using `aws-cdk-lib/assertions`. Assert: table exists with `PAY_PER_REQUEST`; bucket blocks public access; create-Lambda role has `bedrock:InvokeModel` but not `bedrock:*`; two routes exist. Run `npx vitest run` and `npx cdk synth`. Commit `feat: add CDK stack with least-privilege serverless infra`.

---

## Phase 8 — Frontend Decision Viewer

### Task 8.1: Vite React app + decision form
**Files:** `frontend/` Vite scaffold, `frontend/src/api.ts`, `frontend/src/components/DecisionForm.tsx` + test (Vitest + Testing Library). Form posts a student profile + candidate ids. Commit.

### Task 8.2: Provenance view with verification deep-links
**Files:** `frontend/src/components/DecisionView.tsx` + test. Render the recommendation, both confidence numbers, and a per-option evidence table where **every value is a link to its `source.sourceUrl`**. Show a "Verify ✔" affordance. Test asserts each evidence row links to the official `.gov` URL. Commit `feat: add provenance viewer with one-click source verification`.

---

## Phase 9 — CI/CD

### Task 9.1: GitHub Actions workflow
**Files:** `.github/workflows/ci.yml`: on push/PR → setup Node 20 → `npm ci` → `npm run lint` → `npm test` → `npx cdk synth` (in `infra`). No deploy (POC). Commit `ci: add lint/test/synth pipeline`.

---

## Phase 10 — Business-analysis artifacts (the BSA showcase)

Each is a `docs/business-analysis/*.md`, committed separately with `docs:` messages. These are deliverables, not throwaways — write them to interview standard.

- **Task 10.1 `requirements.md`** — functional (FR-1…) + non-functional (NFR-1…: verifiability, no-fabrication, latency, cost) requirements, each with an ID.
- **Task 10.2 `user-stories.md`** — stories with Given/When/Then acceptance criteria (e.g., "As a reviewer, I can verify any cited fact in one click").
- **Task 10.3 `process-flow.md`** — the decision/data flow as a Mermaid sequence diagram.
- **Task 10.4 `data-dictionary.md`** — every `DecisionRecord` field documented (type, source, constraints).
- **Task 10.5 `traceability-matrix.md`** — table mapping requirement ID → user story → component/file → test. This is the BSA centerpiece.

---

## Phase 11 — Architecture docs

- **Task 11.1 `docs/architecture/architecture.md`** — system overview, the 4 Well-Architected lenses (cost/security/reliability/operational excellence) expanded, and the IAM least-privilege story.
- **Task 11.2 `docs/architecture/diagram`** — Mermaid architecture diagram embedded in `architecture.md` (and exported PNG referenced by README).
- **Task 11.3** — add ADR-0002 (DynamoDB over Neptune) and ADR-0003 (structured API calls over RAG/Knowledge Base). Commit each `docs:`.

---

## Phase 12 — The headline proof

### Task 12.1: End-to-end "zero hallucinated evidence" test
**Files:** `tests/e2e/verification.test.ts`.
Run a full `runDecision` against scripted Bedrock output but a **real (or pinned-fixture) Scorecard lookup**, then feed the produced record through `verifyEvidence` with a live re-fetch. Assert `res.ok === true`. This is the test that proves the product's central claim.
Commit `test: prove end-to-end evidence verifiability`.

### Task 12.2: Update README run instructions + screenshot placeholder
Replace the "implementation in progress" note with real local-run and deploy steps. Commit `docs: finalize README with run and deploy guide`.

---

## Definition of done

- `npm test` green (unit + infra + e2e); `npx cdk synth` succeeds; CI green.
- A decision can be created and viewed end-to-end; every cited fact deep-links to its official source and passes `verifyEvidence`.
- All BSA + architecture docs complete; traceability matrix maps every requirement to a test.
