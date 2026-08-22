# Data Dictionary — `DecisionRecord`

This documents every field of the `DecisionRecord` contract and its nested types,
mirroring the Zod schema in
[`backend/src/domain/decisionRecord.ts`](../../backend/src/domain/decisionRecord.ts)
exactly. The Scorecard field map referenced below lives in
[`backend/src/scorecard/fields.ts`](../../backend/src/scorecard/fields.ts).

**Source legend**
- **Client** — supplied in the `POST /decisions` request body.
- **Model** — produced by Claude via the `submit_decision` tool.
- **API** — taken from the College Scorecard API response (mapped by the lookup client).
- **Server** — stamped or computed by the orchestrator/handler; the model's value (if any) is ignored.

---

## `DecisionRecord` (root) — `DecisionRecordSchema`

| Field | Type | Constraints | Source | Notes |
|-------|------|-------------|--------|-------|
| `decisionId` | string | `uuid` | Server | Stamped via injected `uuid()` in `finalizeDraft`. Also the DynamoDB partition key. |
| `timestamp` | string | `datetime` (ISO-8601) | Server | Stamped via injected `now().toISOString()`. |
| `question` | object | see [`Question`](#question--questionschema) | Client | Echoed into the record from the request. |
| `options` | array<[`Option`](#option--optionschema)> | `min(1)` | Model | One entry per candidate school. |
| `chosen` | object | see [`chosen`](#chosen-object) | Model | The selected school + rationale. |
| `overallConfidence` | object | see [`overallConfidence`](#overallconfidence-object) | Mixed | `modelConfidence` from Model; `dataCompleteness` from Server. |
| `evidenceSnapshotKey` | string | (no extra format) | Server | Set to the S3 key `evidence/<decisionId>.json` after snapshotting. Defaults to `pending-snapshot` until the handler sets it. |

**Record-level invariant (`.refine`):** `chosen.schoolId` must equal one of
`options[].schoolId`, else the record is rejected with message
*"chosen.schoolId must match one of options[].schoolId"*.

---

## `question` — `QuestionSchema`

| Field | Type | Constraints | Source | Notes |
|-------|------|-------------|--------|-------|
| `studentProfile` | object | see below | Client | The decision input profile. |
| `studentProfile.budgetUsd` | number | `nonnegative` (≥ 0) | Client | Annual budget in USD. |
| `studentProfile.intendedMajor` | string | — | Client | E.g. `"Computer Science"`. |
| `studentProfile.stateResidence` | string | — | Client | E.g. `"CA"`. Free-form string (no enum). |
| `studentProfile.admissionRealism` | enum | `reach` \| `match` \| `safety` | Client | Self-assessed admission realism. |
| `candidateSchoolIds` | array<string> | `min(1)` | Client | College Scorecard school ids to evaluate. |

---

## `Option` — `OptionSchema`

| Field | Type | Constraints | Source | Notes |
|-------|------|-------------|--------|-------|
| `schoolId` | string | — | Model | Scorecard school id (one of the candidates). |
| `schoolName` | string | — | Model | Human-readable name (from `school.name` via lookup). |
| `evidence` | array<[`EvidenceItem`](#evidenceitem--evidenceitemschema)> | (array; may be empty) | Model | Cited facts for this school. |
| `pros` | array<string> | — | Model | Free-text pros. |
| `cons` | array<string> | — | Model | Free-text cons; data gaps are surfaced here. |
| `optionConfidence` | number | `min(0) max(1)` | Model | Per-option confidence, 0..1. |

---

## `EvidenceItem` — `EvidenceItemSchema`

| Field | Type | Constraints | Source | Notes |
|-------|------|-------------|--------|-------|
| `field` | string | — | Model | Human-readable evidence label (e.g. `"Annual net price"`). |
| `value` | number \| string \| **null** | union | Model / API | The cited value. **`null` for a data gap — never an invented number.** Sentinels (`"NULL"`, `"PrivacySuppressed"`, `""`) are coerced to `null` at lookup. |
| `source` | object | see [`source`](#source--evidencesourceschema) | Model | Provenance of the value. **Required — an item without a source is rejected.** |
| `asOf` | string | — | Model | Vintage of the value (e.g. a year, `"2024"`). |

---

## `source` — `EvidenceSourceSchema`

| Field | Type | Constraints | Source | Notes |
|-------|------|-------------|--------|-------|
| `schoolId` | string | — | Model | The school the value belongs to; verification keys off this id. |
| `scorecardField` | string | — | Model | Exact Scorecard API field path (e.g. `latest.cost.avg_net_price.public`). The re-verification key. |
| `sourceUrl` | string | `url` | Model | Public deep link, `https://collegescorecard.ed.gov/school/?<schoolId>` (see `schoolUrl`). |

---

## `chosen` (object)

| Field | Type | Constraints | Source | Notes |
|-------|------|-------------|--------|-------|
| `schoolId` | string | must be in `options[].schoolId` (record-level invariant) | Model | The recommended school. |
| `rationale` | string | — | Model | Why this school was chosen. |

---

## `overallConfidence` (object)

| Field | Type | Constraints | Source | Notes |
|-------|------|-------------|--------|-------|
| `modelConfidence` | number | `min(0) max(1)` | Model | Claude's self-reported confidence. |
| `dataCompleteness` | number | `min(0) max(1)` | **Server** | **Always recomputed** by `computeDataCompleteness` from the **chosen** option's evidence: (non-null required fields present ÷ total required). The model's value is discarded. |

---

## Reference: Scorecard field map (`SCORECARD_FIELDS`)

The canonical evidence labels and the required set used for `dataCompleteness`.

| Label (`field` / map key) | Scorecard API path (`scorecardField`) | In `REQUIRED_FIELDS`? |
|---------------------------|----------------------------------------|-----------------------|
| `netPrice` | `latest.cost.avg_net_price.public` | Yes |
| `gradRate` | `latest.completion.completion_rate_4yr_150nt` | Yes |
| `admissionRate` | `latest.admissions.admission_rate.overall` | Yes |
| `medianEarnings` | `latest.earnings.10_yrs_after_entry.median` | Yes |
| `schoolName` | `school.name` | No (label, not scored) |

`REQUIRED_FIELDS` = `[netPrice, gradRate, admissionRate, medianEarnings]`. With all
four present and non-null, `dataCompleteness = 1.0`; with two of four, `0.5`; any
`null` counts as missing.

---

## Notes on data integrity

- **Values may be `number | string | null`.** The verifier tolerates stringified
  numbers (`"112000"` vs `112000`) but treats a non-null cited value against an
  absent/`null` source as a **mismatch** — and a legitimate `0` or `""` from the
  source is *not* coerced to `null`.
- **`dataCompleteness` is server-owned.** It is the single number a consumer can
  trust without trusting the model.
- **Server-owned fields** (`decisionId`, `timestamp`, `evidenceSnapshotKey`,
  `overallConfidence.dataCompleteness`) are deliberately **not** part of the
  `submit_decision` tool input schema — the model never sets them.
