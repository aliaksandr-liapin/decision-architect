# ADR-0002: Use DynamoDB (not Neptune/graph) for DecisionRecord storage

- **Status:** Accepted
- **Date:** 2026-06-19

## Context

The POC stores one document per decision: a `DecisionRecord` retrieved by its
`decisionId`. The only access patterns are write-one and read-one-by-id — `PutItem`
and `GetItem` on a single key (`backend/src/store/repository.ts`). There are no
cross-decision queries, no traversals, and no relationship navigation in scope.

The product's thesis does, however, point at a future "decision memory": a longitudinal
graph linking decisions, the evidence they cite, and revisits over time. That future
shape invites a graph database, so the storage choice is worth recording deliberately.

## Options considered

1. **Amazon DynamoDB** — serverless, on-demand (`PAY_PER_REQUEST`), single-digit-ms
   single-key reads, no capacity to provision, no idle cost. A perfect fit for
   key-value access by `decisionId`.
2. **Amazon Neptune (graph)** — purpose-built for richly connected data and traversals.
   But it is cluster-based (provisioned instances, VPC), carries continuous idle cost,
   and adds operational surface — all to serve an access pattern that is, today, a
   single-key lookup.
3. **Amazon RDS / relational** — capable, but also provisioned/always-on, and over-built
   for one-document-by-id with a JSON-shaped record.

## Decision

Use **DynamoDB**, partition key `decisionId`, billing mode `PAY_PER_REQUEST`. It matches
the actual access pattern exactly, aligns with the serverless / no-idle-cost posture of
the rest of the stack, and keeps the operational footprint near zero. Choosing a graph
database now would be paying — in cost and complexity — for relationships the POC does
not have.

## Consequences

- Reads and writes are simple, fast, and cheap; no capacity planning.
- The schema is the application-level `DecisionRecordSchema`, validated on write and
  read — DynamoDB stays a flexible document store.
- Cross-decision queries are **not** supported by this design and are explicitly out of
  scope for the POC.
- **When a graph DB becomes justified:** the trigger is the "decision memory" feature —
  when the system must answer questions *across* decisions (e.g. "which decisions cited
  this school / this evidence item," "how did a recommendation change on revisit,"
  "trace shared evidence across a population of decisions"). At that point relationship
  traversal becomes a first-class access pattern and Neptune (or DynamoDB with a
  deliberate single-table/adjacency-list design) should be reconsidered. Until that
  pattern exists, a graph database is premature.
