import { describe, it, expect } from "vitest";
import * as cdk from "aws-cdk-lib";
import { Template, Match } from "aws-cdk-lib/assertions";
import { DecisionArchitectStack } from "../lib/decision-architect-stack.js";

/**
 * CDK assertion tests. These synth the stack into a CloudFormation template and
 * assert on its resources/properties — fast, credential-free, and they pin the
 * security-critical decisions (table key, locked-down bucket, least-privilege
 * IAM, routes) so they cannot silently regress.
 */
describe("DecisionArchitectStack", () => {
  const app = new cdk.App();
  const stack = new DecisionArchitectStack(app, "TestStack");
  const template = Template.fromStack(stack);

  it("creates a PAY_PER_REQUEST DynamoDB table keyed on decisionId", () => {
    template.hasResourceProperties("AWS::DynamoDB::Table", {
      BillingMode: "PAY_PER_REQUEST",
      KeySchema: Match.arrayWith([
        { AttributeName: "decisionId", KeyType: "HASH" },
      ]),
    });
  });

  it("locks down the evidence S3 bucket (all public access blocked)", () => {
    template.hasResourceProperties("AWS::S3::Bucket", {
      PublicAccessBlockConfiguration: {
        BlockPublicAcls: true,
        BlockPublicPolicy: true,
        IgnorePublicAcls: true,
        RestrictPublicBuckets: true,
      },
    });
  });

  it("creates exactly two application Lambda functions (Node 20)", () => {
    // Note: a third AWS::Lambda::Function exists — the CDK-managed
    // auto-delete-objects custom-resource provider for the POC bucket (a
    // different runtime). The two *application* functions are the Node 20 ones.
    const node20Functions = Object.values(
      template.findResources("AWS::Lambda::Function"),
    ).filter((fn) => fn.Properties?.Runtime === "nodejs20.x");
    expect(node20Functions).toHaveLength(2);
  });

  it("creates two HTTP API routes (POST /decisions, GET /decisions/{id})", () => {
    template.resourceCountIs("AWS::ApiGatewayV2::Route", 2);
    template.hasResourceProperties("AWS::ApiGatewayV2::Route", {
      RouteKey: "POST /decisions",
    });
    template.hasResourceProperties("AWS::ApiGatewayV2::Route", {
      RouteKey: "GET /decisions/{id}",
    });
  });

  /**
   * Helper: collect every IAM policy statement across all AWS::IAM::Policy
   * resources, flattening each statement's Action into a string[] so we can
   * reason about which actions appear and on what resource.
   */
  function allPolicyStatements(): Array<{
    actions: string[];
    resource: unknown;
  }> {
    const policies = template.findResources("AWS::IAM::Policy");
    const statements: Array<{ actions: string[]; resource: unknown }> = [];
    for (const policy of Object.values(policies)) {
      const doc = policy.Properties?.PolicyDocument as
        | { Statement?: unknown[] }
        | undefined;
      for (const raw of doc?.Statement ?? []) {
        const stmt = raw as { Action?: string | string[]; Resource?: unknown };
        const actions =
          stmt.Action === undefined
            ? []
            : Array.isArray(stmt.Action)
              ? stmt.Action
              : [stmt.Action];
        statements.push({ actions, resource: stmt.Resource });
      }
    }
    return statements;
  }

  it("grants bedrock:InvokeModel scoped — never bedrock:* and never resource '*'", () => {
    const statements = allPolicyStatements();
    const bedrockStmts = statements.filter((s) =>
      s.actions.some((a) => a.startsWith("bedrock:")),
    );

    // Exactly the InvokeModel action is granted, nothing wider.
    expect(bedrockStmts.length).toBeGreaterThan(0);
    const allBedrockActions = bedrockStmts.flatMap((s) =>
      s.actions.filter((a) => a.startsWith("bedrock:")),
    );
    expect(allBedrockActions).toContain("bedrock:InvokeModel");
    // No wildcard bedrock action anywhere.
    expect(allBedrockActions).not.toContain("bedrock:*");
    for (const action of allBedrockActions) {
      expect(action).toBe("bedrock:InvokeModel");
    }

    // The bedrock statement's resource is NOT a blanket "*". It must be the
    // region-scoped foundation-model / inference-profile ARN(s).
    for (const stmt of bedrockStmts) {
      expect(stmt.resource).not.toBe("*");
      const serialized = JSON.stringify(stmt.resource);
      expect(serialized).toMatch(/foundation-model|inference-profile/);
    }
  });

  it("never grants bedrock to the get-Lambda's role", () => {
    // The get-Lambda is read-only on DynamoDB; no Bedrock anywhere on its role.
    // Identify the get function's role logical id, then assert no IAM policy
    // attached to that role carries a bedrock action.
    const functions = template.findResources("AWS::Lambda::Function");
    const getFnEntry = Object.entries(functions).find(([logicalId]) =>
      logicalId.startsWith("GetDecisionFn"),
    );
    expect(getFnEntry).toBeDefined();
    const getFnRoleRef = (
      getFnEntry![1].Properties?.Role as { "Fn::GetAtt"?: [string, string] }
    )["Fn::GetAtt"]?.[0];
    expect(getFnRoleRef).toBeDefined();

    const policies = template.findResources("AWS::IAM::Policy");
    for (const policy of Object.values(policies)) {
      const roles = (policy.Properties?.Roles ?? []) as Array<{
        Ref?: string;
      }>;
      const attachedToGetFn = roles.some((r) => r.Ref === getFnRoleRef);
      if (!attachedToGetFn) continue;
      const doc = policy.Properties?.PolicyDocument as {
        Statement?: Array<{ Action?: string | string[] }>;
      };
      for (const stmt of doc.Statement ?? []) {
        const actions = Array.isArray(stmt.Action)
          ? stmt.Action
          : stmt.Action !== undefined
            ? [stmt.Action]
            : [];
        for (const action of actions) {
          expect(action.startsWith("bedrock:")).toBe(false);
        }
      }
    }
  });
});
