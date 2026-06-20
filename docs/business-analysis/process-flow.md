# Process Flow — Decision Provenance Engine (POC)

This is the end-to-end decision/data flow as built: from a `POST /decisions`
request, through the agent's tool-use loop against the College Scorecard, to the
frozen evidence snapshot, the persisted record, and finally one-click
verification by a Reviewer.

Related: [requirements](./requirements.md) · [user stories](./user-stories.md) ·
[data dictionary](./data-dictionary.md).

---

## Sequence diagram

```mermaid
sequenceDiagram
    autonumber
    actor User as Decision-Maker
    participant API as API Gateway (HTTP v2)
    participant Create as Lambda: createDecision
    participant Orc as Orchestrator (runDecision)
    participant LLM as Bedrock (Claude)
    participant SC as College Scorecard API
    participant S3 as S3 (evidence snapshot)
    participant DDB as DynamoDB (decisions)
    actor Reviewer

    User->>API: POST /decisions { question }
    API->>Create: invoke (event.body)
    Create->>Create: parse JSON + QuestionSchema.safeParse
    Note over Create: invalid body/JSON/schema -> 400 (no downstream work)

    Create->>Orc: runDecision(question, deps)
    Orc->>LLM: invokeModel(messages, tools)

    loop For every candidate school
        LLM-->>Orc: tool_use scorecard_lookup(schoolId)
        Orc->>SC: GET /v1/schools?id&fields&api_key
        SC-->>Orc: results[0] (raw fields)
        Note over Orc,SC: missing / "NULL" / "PrivacySuppressed" / "" -> null
        Orc->>Orc: rawById[schoolId] = raw
        Orc-->>LLM: tool_result { schoolId, fields }
    end

    LLM-->>Orc: tool_use submit_decision(draft)
    Orc->>Orc: finalizeDraft: stamp decisionId, timestamp;<br/>RECOMPUTE dataCompleteness (ignore model's)
    Orc->>Orc: DecisionRecordSchema.safeParse(candidate)
    Note over Orc: invalid -> return zod issues, retry ONCE, then throw

    Orc-->>Create: { record, rawById }
    Create->>S3: putSnapshot(decisionId, rawById) -> evidence/<id>.json
    S3-->>Create: snapshot key
    Create->>Create: record.evidenceSnapshotKey = key
    Create->>DDB: saveDecision(record) [validate-on-write]
    DDB-->>Create: ok
    Create-->>API: 201 { DecisionRecord }
    API-->>User: 201 { DecisionRecord }

    Note over Reviewer,SC: Verification (the headline)
    Reviewer->>API: GET /decisions/{id}
    API-->>Reviewer: 200 { DecisionRecord } [re-validated on read]
    Reviewer->>SC: open source.sourceUrl / re-fetch scorecardField
    SC-->>Reviewer: official value
    Reviewer->>Reviewer: verifyEvidence -> { ok, mismatches[], checked }
```

---

## Narrative

1. **Submit & validate.** The Decision-Maker posts a `question`. The
   `createDecision` handler parses the JSON body and validates it with
   `QuestionSchema`. Anything malformed returns **400** before any model or API
   call is made.
2. **Agent loop.** `runDecision` drives the agent: it sends the conversation and
   tool definitions to Bedrock, and for each `scorecard_lookup` tool call it runs
   the lookup and feeds a `tool_result` back. The model must look up every
   candidate before deciding.
3. **Gap-safe lookups.** The Scorecard client maps each requested field path to a
   labeled value, coercing absent fields and the API's null-sentinels
   (`"NULL"`, `"PrivacySuppressed"`, `""`) to `null` — a data gap is never a
   fabricated number.
4. **Submit & finalize server-side.** When the model calls `submit_decision`, the
   server stamps `decisionId` and `timestamp`, sets the snapshot key, and
   **recomputes** `dataCompleteness` from the chosen option's evidence — it never
   trusts the model's number. The candidate is validated against
   `DecisionRecordSchema`.
5. **Snapshot, then persist.** The raw per-school responses are frozen to S3 at
   `evidence/<decisionId>.json`; the resulting key is set on the record, which is
   then validated again and written to DynamoDB.
6. **Retrieve & verify.** A Reviewer fetches the record (re-validated on read) and
   verifies any cited value against the live source — by opening the deep link or
   running `verifyEvidence`, which returns `ok`, the `mismatches`, and the count
   `checked`.

---

## Error & edge paths

| Trigger | Behavior | Status |
|---------|----------|--------|
| Missing body / invalid JSON / schema-invalid `question` | Reject before any downstream work | **400** |
| `scorecard_lookup` HTTP failure, network error, or bad JSON | Throw a labeled error (`Scorecard lookup failed for <id>: ...`); pipeline surfaces it; no partial record persisted | **502** |
| Source has no value / null-sentinel for a field | Evidence value `= null`; lowers `dataCompleteness`; surfaced as a con | (within 201) |
| Model returns no actionable tool call | Orchestrator throws | **502** |
| `scorecard_lookup` called without a string `schoolId` | Orchestrator throws | **502** |
| `submit_decision` draft fails schema validation | Return zod issues to the model, **retry once**; second failure throws | **502** (if it throws) |
| Mixed turn (both `submit_decision` and `scorecard_lookup`) | Submit takes precedence (finalize wins) | (within 201) |
| `GET /decisions/{id}` unknown id | Not found | **404** |
| `GET /decisions/{id}` missing id | Bad request | **400** |
| Any thrown error reaching the create handler | Short message returned; **stack trace never leaked** | **502** |
