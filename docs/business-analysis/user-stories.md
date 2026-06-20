# User Stories — Decision Provenance Engine (POC)

Stories use **Given / When / Then** acceptance criteria that map to concrete,
testable behavior in the implemented system. Each story references the functional
and non-functional requirement IDs from [`requirements.md`](./requirements.md);
the [traceability matrix](./traceability-matrix.md) links them onward to files
and tests.

## Personas

- **Decision-Maker** — a student or family member who submits a profile and
  candidate schools and receives a recommendation they can act on.
- **Reviewer / Auditor** — the persona who verifies *why* the agent decided what
  it did. This is the seed of the future **"Decision Architect"** role: someone
  who audits AI reasoning against source truth.
- **Operator** — the engineer who deploys, secures, and observes the system.

---

## Headline story

### US-1 — Verify any cited fact in one click (Reviewer)

> **As a** Reviewer, **I want to** verify any cited fact against its official
> source, **so that** I can trust the recommendation without taking the agent's
> word for it.

**Acceptance criteria**

- **Given** a `DecisionRecord`, **when** I inspect any evidence item, **then** it
  carries a `source.scorecardField` (exact API field path) and a `source.sourceUrl`
  deep link to the official `collegescorecard.ed.gov` page for that `schoolId`.
- **Given** an evidence item, **when** I re-fetch the value from the source for
  that field, **then** the cited value equals the source value (or both are `null`).
- **Given** a record where a cited value does **not** match the source, **when**
  verification runs, **then** it reports `ok: false` and lists the mismatch with
  `{ schoolId, scorecardField, cited, actual }`.

*Requirements:* FR-4, FR-14, NFR-1, NFR-2.

---

## Decision-Maker stories

### US-2 — Submit a decision request

> **As a** Decision-Maker, **I want to** submit my profile and a short list of
> candidate schools, **so that** I get a structured, best-fit recommendation.

**Acceptance criteria**

- **Given** a valid `question` (profile + at least one `candidateSchoolIds`),
  **when** I `POST /decisions`, **then** I receive **201** with a schema-valid
  `DecisionRecord`.
- **Given** a request missing the body or with invalid JSON, **when** I post it,
  **then** I receive **400** and no agent/lookup work is performed.
- **Given** a request whose `candidateSchoolIds` is empty or whose
  `admissionRealism` is not `reach|match|safety`, **when** I post it, **then** I
  receive **400** with the validation issues.

*Requirements:* FR-1, FR-2.

### US-3 — Get an evidence-backed recommendation per candidate

> **As a** Decision-Maker, **I want** each candidate evaluated with real published
> figures, **so that** the pros and cons reflect facts, not guesses.

**Acceptance criteria**

- **Given** my candidate list, **when** the agent runs, **then** it looks up
  **every** candidate (once per `schoolId`) before choosing.
- **Given** the recommendation, **when** I read it, **then** `chosen.schoolId` is
  one of the candidates I submitted, with a rationale.
- **Given** each option, **when** I read it, **then** it has cited evidence, pros,
  cons, and a per-option confidence.

*Requirements:* FR-3, FR-10.

### US-4 — Trust is reported honestly, gaps and all

> **As a** Decision-Maker, **I want** to see how confident the system is and how
> complete the underlying data was, **so that** I know when to seek a second opinion.

**Acceptance criteria**

- **Given** a recommendation, **when** I read `overallConfidence`, **then** it
  shows both `modelConfidence` and `dataCompleteness`.
- **Given** the chosen school is missing some required fields, **when** the record
  is produced, **then** `dataCompleteness` is below 1.0 and reflects the missing
  fields (e.g. half present → 0.5).
- **Given** the source has no value for a field, **when** evidence is recorded,
  **then** the value is `null` — never an invented number.

*Requirements:* FR-5, FR-6, FR-7, NFR-3.

### US-5 — Retrieve a past decision

> **As a** Decision-Maker, **I want to** look up a decision by its id, **so that**
> I can revisit or share the recommendation.

**Acceptance criteria**

- **Given** an existing `decisionId`, **when** I `GET /decisions/{id}`, **then** I
  receive **200** with the stored record.
- **Given** an unknown id, **when** I get it, **then** I receive **404**.
- **Given** no id in the path, **when** I get it, **then** I receive **400**.

*Requirements:* FR-12, FR-13.

---

## Reviewer / Auditor stories

### US-6 — The completeness score cannot be gamed by the model

> **As a** Reviewer, **I want** the data-completeness score computed by the server,
> **so that** the model cannot inflate its own trustworthiness.

**Acceptance criteria**

- **Given** a model that reports a high `dataCompleteness`, **when** the record is
  finalized, **then** the server overwrites it with the value recomputed from the
  chosen option's evidence.
- **Given** the chosen option's evidence, **when** completeness is computed,
  **then** it counts only non-null required fields present ÷ total required.

*Requirements:* FR-7, NFR-3, NFR-2.

### US-7 — Evidence is frozen as-of the decision

> **As a** Reviewer, **I want** the raw source responses preserved at decision
> time, **so that** I can tell a source change from a fabrication later.

**Acceptance criteria**

- **Given** a created decision, **when** it is stored, **then** the raw per-school
  responses are written to S3 at `evidence/<decisionId>.json` and the
  `evidenceSnapshotKey` is set on the record before it is saved.

*Requirements:* FR-11, FR-8.

### US-8 — A malformed agent output never becomes a stored decision

> **As a** Reviewer, **I want** invalid agent output rejected, **so that** every
> persisted record is schema-valid and provenance-clean.

**Acceptance criteria**

- **Given** the agent's first submission fails schema validation, **when** the
  orchestrator runs, **then** it returns the error to the model and retries
  exactly once, then succeeds if the retry is valid.
- **Given** two consecutive invalid submissions, **when** the orchestrator runs,
  **then** it throws (no record is produced).
- **Given** an invalid record reaches the repository, **when** a save is attempted,
  **then** it throws and no write occurs.

*Requirements:* FR-9, FR-12.

---

### US-12 — Click any cited number to verify it (Viewer)

> **As a** Decision-Maker (or Reviewer) using the Viewer, **I want** every cited
> number to be a link to its official source, **so that** I can confirm it in one
> click.

**Acceptance criteria**

- **Given** a rendered decision, **when** I look at any option's evidence table,
  **then** every value is a link whose `href` is that item's `source.sourceUrl`,
  including options other than the chosen one (each with its own distinct href).
- **Given** a rendered decision, **when** I read the header, **then** both
  `modelConfidence` and `dataCompleteness` are shown.
- **Given** an evidence value that is `null`, **when** the row renders, **then** it
  shows a "no data" affordance — not the text `"null"` and not a broken link.
- **Given** any evidence row, **when** it renders, **then** it offers a "Verify"
  affordance.

*Requirements:* FR-16, NFR-1.

---

## Operator stories

### US-9 — Least-privilege, locked-down infrastructure

> **As an** Operator, **I want** each function to hold only the permissions it
> needs and storage locked down, **so that** a compromise has minimal blast radius.

**Acceptance criteria**

- **Given** the create-Lambda role, **when** I inspect its policy, **then** it has
  `bedrock:InvokeModel` scoped to in-region model/inference-profile ARNs — never
  `bedrock:*`, never resource `*`.
- **Given** the get-Lambda role, **when** I inspect it, **then** it has no Bedrock
  permission and DynamoDB read only.
- **Given** the evidence bucket, **when** I inspect it, **then** all public access
  is blocked.

*Requirements:* NFR-4, NFR-5.

### US-10 — Pay-per-request, infrastructure-as-code

> **As an** Operator, **I want** on-demand serverless infra defined as code,
> **so that** there is no idle cost and provisioning is repeatable.

**Acceptance criteria**

- **Given** the DynamoDB table, **when** I inspect it, **then** its billing mode is
  `PAY_PER_REQUEST` and its key is `decisionId`.
- **Given** the stack, **when** it synthesizes, **then** exactly two application
  Lambdas (Node 20) and the two HTTP routes (`POST /decisions`,
  `GET /decisions/{id}`) exist.

*Requirements:* NFR-6, NFR-9.

### US-11 — A downstream failure fails loudly and safely

> **As an** Operator, **I want** failures surfaced without leaking internals or
> persisting partial records, **so that** the system is safe and debuggable.

**Acceptance criteria**

- **Given** the decision pipeline throws, **when** I call `POST /decisions`,
  **then** I receive **502** with a short message and no stack trace, and no
  record is persisted.

*Requirements:* FR-15, NFR-8.

---

## Future stories (not yet implemented)

- **US-F2 (Operator):** *Require authentication and throttle the API.* — NFR-11.
- **US-F3 (Auditor):** *Export an EU AI Act-style event record.* — NFR-12.
