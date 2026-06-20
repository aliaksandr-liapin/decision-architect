#!/usr/bin/env node
import * as cdk from "aws-cdk-lib";
import { DecisionArchitectStack } from "../lib/decision-architect-stack.js";

const app = new cdk.App();

// Env-agnostic synth: no hardcoded account/region so `cdk synth` works without
// real AWS credentials in CI. When deploying for real, CDK picks up the
// account/region from the executing CLI profile/environment.
new DecisionArchitectStack(app, "DecisionArchitectStack", {
  description:
    "Decision Architect POC — serverless decision-provenance pipeline (DynamoDB, S3, Lambda, HTTP API, Bedrock).",
});
