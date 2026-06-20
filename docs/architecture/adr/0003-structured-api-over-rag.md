# ADR-0003: Ground the agent on structured API calls (not RAG / Knowledge Bases)

- **Status:** Accepted
- **Date:** 2026-06-19

## Context

The agent must cite facts about schools (net price, graduation rate, admission rate,
median earnings — `backend/src/scorecard/fields.ts`). The product's core guarantee is
**zero hallucinated evidence**: every cited value must be the *exact* figure an official
source reports, and a reviewer must be able to verify it in one click
(`backend/src/domain/verifyEvidence.ts`).

There are two broad ways to feed source facts to a Bedrock-hosted model: retrieve prose
about each school (RAG) and let the model read figures out of it, or call the source's
structured API and hand the model exact field values.

## Options considered

1. **Direct structured College Scorecard API calls** (chosen). The model uses a
   `scorecard_lookup(schoolId)` tool; the backend fetches exact, typed field values
   (`latest.cost.avg_net_price.public`, etc.), normalizes the API's null-sentinels to
   `null`, and returns labeled values. Each value maps to one field path with a deep
   link, so it is exactly re-fetchable and verifiable.
2. **RAG over prose / Amazon Bedrock Knowledge Bases + OpenSearch.** Embed and retrieve
   text passages about schools, then let the model extract numbers from the retrieved
   prose. Standard for unstructured corpora.

## Decision

Use **direct structured API calls** via the `scorecard_lookup` tool. The College
Scorecard exposes the exact fields we need with a stable, machine-addressable schema, so
retrieval over prose adds a lossy, hallucination-prone layer for no benefit.

## Consequences

- **Verifiability is exact, not approximate.** A cited value is a single field from a
  single school id, with a deep link; `verifyEvidence` re-fetches that exact field and
  compares — the no-hallucination guarantee is *provable*, not merely likely. RAG would
  reintroduce the failure mode the product exists to eliminate: the model reading a wrong
  number out of retrieved text.
- **Honest gaps.** A field the source does not report becomes `null` (lowering
  `dataCompleteness`), never a number invented from nearby prose.
- **Lower cost and operational surface.** No embedding pipeline, no vector store
  (OpenSearch), no Knowledge Base to provision, sync, and pay for — consistent with the
  serverless, no-idle-cost posture.
- **Trade-off:** this approach is only as broad as the fields wired into the tool, and it
  assumes a structured source exists. For the College Scorecard substrate that holds. If
  the product later needs to ground on genuinely unstructured material (e.g. free-text
  policy documents), RAG would become the right tool **for that source** — but it would
  not replace structured calls where a structured, verifiable API is available.
