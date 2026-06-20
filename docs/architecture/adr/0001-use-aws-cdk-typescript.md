# ADR-0001: Use AWS CDK (TypeScript) for Infrastructure as Code

- **Status:** Accepted
- **Date:** 2026-06-19

## Context

The Decision Provenance Engine POC is fully serverless (Lambda, API Gateway, DynamoDB,
S3, Bedrock). Infrastructure must be reproducible, reviewable, and a clear signal of
AWS-native architecture skill for a portfolio aimed at an AWS Architect role.

## Options considered

1. **AWS CDK (TypeScript)** — imperative IaC, AWS-native, shares the TypeScript toolchain
   with backend and frontend.
2. **AWS SAM** — simplest for pure serverless, but narrower; reads as a single-purpose tool.
3. **Terraform** — powerful and multi-cloud, but dilutes the AWS-native narrative and adds
   a separate HCL toolchain.

## Decision

Use **AWS CDK (TypeScript)**. It maximizes the AWS Architect signal, unifies the language
across the stack, supports `cdk synth` as a CI gate, and expresses least-privilege IAM and
Well-Architected patterns cleanly in code.

## Consequences

- One language (TypeScript) across infra/backend/frontend.
- CI can fail fast on `cdk synth`.
- Slightly more boilerplate than SAM, accepted for the architectural expressiveness.
