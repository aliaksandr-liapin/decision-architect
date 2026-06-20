import * as path from "node:path";
import { fileURLToPath } from "node:url";
import {
  Stack,
  type StackProps,
  Duration,
  RemovalPolicy,
  CfnOutput,
  aws_dynamodb as dynamodb,
  aws_s3 as s3,
  aws_ssm as ssm,
  aws_iam as iam,
  aws_lambda as lambda,
  aws_lambda_nodejs as nodejs,
  aws_apigatewayv2 as apigwv2,
  aws_apigatewayv2_integrations as integrations,
} from "aws-cdk-lib";
import { Construct } from "constructs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Backend handler sources live in the sibling `backend` workspace.
const BACKEND_SRC = path.join(__dirname, "..", "..", "backend", "src");

// SSM parameter names for runtime config/secrets. Kept as constants so the
// Lambda env wiring and the IAM grants reference the exact same names.
const MODEL_ID_PARAM = "/decision-architect/model-id";
const DATA_GOV_API_KEY_PARAM = "/decision-architect/data-gov-api-key";

/**
 * Decision Architect POC infrastructure.
 *
 * Well-Architected, least-privilege serverless stack:
 *   - DynamoDB (decisions) keyed on `decisionId`
 *   - S3 (raw evidence snapshots), locked down + 30-day lifecycle
 *   - SSM parameters for config (MODEL_ID) and the Scorecard API key
 *   - Two Lambda NodejsFunctions (create / get), each scoped to exactly the
 *     resources and actions it needs
 *   - HTTP API (API Gateway v2) routing POST /decisions and GET /decisions/{id}
 */
export class DecisionArchitectStack extends Stack {
  constructor(scope: Construct, id: string, props?: StackProps) {
    super(scope, id, props);

    // ---------------------------------------------------------------------
    // DynamoDB: decisions table. Partition key MUST be `decisionId` — this is
    // the key the backend repository reads/writes on.
    // ---------------------------------------------------------------------
    const table = new dynamodb.Table(this, "DecisionsTable", {
      partitionKey: {
        name: "decisionId",
        type: dynamodb.AttributeType.STRING,
      },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      // POC: tear the table down with the stack. Production would RETAIN.
      removalPolicy: RemovalPolicy.DESTROY,
    });

    // ---------------------------------------------------------------------
    // S3: raw evidence snapshots. Private, encrypted, TLS-only, short-lived.
    // ---------------------------------------------------------------------
    const evidenceBucket = new s3.Bucket(this, "EvidenceBucket", {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      lifecycleRules: [
        {
          // Evidence snapshots are ephemeral provenance artifacts for the POC.
          expiration: Duration.days(30),
        },
      ],
      // POC: empty + delete the bucket with the stack.
      removalPolicy: RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
    });

    // ---------------------------------------------------------------------
    // SSM parameters for runtime config/secrets.
    //
    // SECURITY NOTE: CDK's `StringParameter` cannot create a SecureString
    // directly (CloudFormation does not support creating SecureString values).
    // For this POC the Scorecard API key is stored as a plain String parameter.
    // PRODUCTION must instead use an SSM SecureString or AWS Secrets Manager,
    // and the Lambda should fetch the secret at runtime (not bake it into the
    // function environment). The `parameterName`s are stable so a real secret
    // can be provisioned out-of-band and the Lambda re-pointed at it.
    // ---------------------------------------------------------------------
    const modelIdParam = new ssm.StringParameter(this, "ModelIdParam", {
      parameterName: MODEL_ID_PARAM,
      // Placeholder; the exact region-specific Bedrock model / inference-profile
      // id must be confirmed and set out-of-band before real use.
      stringValue: "anthropic.claude-opus-4-8",
      description: "Bedrock Claude model / inference-profile id for the pipeline.",
    });

    const dataGovApiKeyParam = new ssm.StringParameter(
      this,
      "DataGovApiKeyParam",
      {
        parameterName: DATA_GOV_API_KEY_PARAM,
        // Placeholder only — replace with a real key via a SecureString /
        // Secrets Manager in production (see SECURITY NOTE above).
        stringValue: "REPLACE_ME",
        description:
          "College Scorecard (data.gov) API key. POC placeholder — use a SecureString/Secrets Manager in production.",
      },
    );

    // ---------------------------------------------------------------------
    // Lambda functions. esbuild bundling (via NodejsFunction) runs locally — no
    // Docker required in CI — and tree-shakes the AWS SDK out (Node 20 runtime
    // provides @aws-sdk/* natively).
    // ---------------------------------------------------------------------
    const commonBundling: nodejs.BundlingOptions = {
      // The Node 20 Lambda runtime ships the AWS SDK v3; keep it external so we
      // don't bundle (and pay cold-start for) megabytes of SDK.
      externalModules: [
        "@aws-sdk/client-bedrock-runtime",
        "@aws-sdk/client-dynamodb",
        "@aws-sdk/client-s3",
        "@aws-sdk/lib-dynamodb",
      ],
      target: "node20",
      format: nodejs.OutputFormat.ESM,
      minify: true,
      sourceMap: true,
    };

    const createDecisionFn = new nodejs.NodejsFunction(
      this,
      "CreateDecisionFn",
      {
        entry: path.join(BACKEND_SRC, "handlers", "createDecision.ts"),
        handler: "handler",
        runtime: lambda.Runtime.NODEJS_20_X,
        architecture: lambda.Architecture.ARM_64,
        timeout: Duration.seconds(30),
        memorySize: 512,
        bundling: commonBundling,
        environment: {
          DECISIONS_TABLE: table.tableName,
          EVIDENCE_BUCKET: evidenceBucket.bucketName,
          // Resolved at synth time from SSM (plain String params). The key is a
          // POC placeholder; production should fetch a SecureString/secret at
          // runtime rather than injecting it into the function environment.
          MODEL_ID: ssm.StringParameter.valueForStringParameter(
            this,
            MODEL_ID_PARAM,
          ),
          DATA_GOV_API_KEY: ssm.StringParameter.valueForStringParameter(
            this,
            DATA_GOV_API_KEY_PARAM,
          ),
        },
      },
    );

    const getDecisionFn = new nodejs.NodejsFunction(this, "GetDecisionFn", {
      entry: path.join(BACKEND_SRC, "handlers", "getDecision.ts"),
      handler: "handler",
      runtime: lambda.Runtime.NODEJS_20_X,
      architecture: lambda.Architecture.ARM_64,
      timeout: Duration.seconds(30),
      memorySize: 512,
      bundling: commonBundling,
      environment: {
        DECISIONS_TABLE: table.tableName,
      },
    });

    // ---------------------------------------------------------------------
    // Least-privilege IAM — the portfolio signal.
    // ---------------------------------------------------------------------

    // DynamoDB: create needs read+write; get needs read only.
    table.grantReadWriteData(createDecisionFn);
    table.grantReadData(getDecisionFn);

    // S3: create only ever PUTs snapshots — grant write only, never read.
    evidenceBucket.grantPut(createDecisionFn);

    // Bedrock: ONLY `bedrock:InvokeModel` (the Converse API action), and only on
    // foundation models / inference profiles in THIS region — never `bedrock:*`
    // and never a blanket `*` resource. MODEL_ID may be a cross-region inference
    // profile (e.g. `us.anthropic.claude-opus-4-8`), so both the foundation-model
    // ARN and the inference-profile ARN are included, scoped to the region.
    createDecisionFn.addToRolePolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.ALLOW,
        // The model segment of the ARN is intentionally wildcarded: MODEL_ID is
        // config-driven (SSM/synth-time token) and inference-profile ids vary by
        // region — while the action stays scoped to exactly `bedrock:InvokeModel`.
        actions: ["bedrock:InvokeModel"],
        resources: [
          // Foundation models are account-less in their ARN.
          `arn:aws:bedrock:${this.region}::foundation-model/*`,
          // Inference profiles are account-scoped.
          `arn:aws:bedrock:${this.region}:${this.account}:inference-profile/*`,
        ],
      }),
    );

    // SSM: defense-in-depth read grant on exactly the two parameter ARNs the
    // create-Lambda may need at runtime (the values are also injected at synth,
    // but a runtime SecureString fetch in production would require this grant).
    modelIdParam.grantRead(createDecisionFn);
    dataGovApiKeyParam.grantRead(createDecisionFn);

    // ---------------------------------------------------------------------
    // API Gateway HTTP API (v2): POST /decisions, GET /decisions/{id}.
    // ---------------------------------------------------------------------
    // This POC API is intentionally unauthenticated; production would add a
    // JWT/Cognito authorizer + throttling/usage plan.
    const httpApi = new apigwv2.HttpApi(this, "DecisionApi", {
      description: "Decision Architect HTTP API",
    });

    httpApi.addRoutes({
      path: "/decisions",
      methods: [apigwv2.HttpMethod.POST],
      integration: new integrations.HttpLambdaIntegration(
        "CreateDecisionIntegration",
        createDecisionFn,
      ),
    });

    httpApi.addRoutes({
      path: "/decisions/{id}",
      methods: [apigwv2.HttpMethod.GET],
      integration: new integrations.HttpLambdaIntegration(
        "GetDecisionIntegration",
        getDecisionFn,
      ),
    });

    // ---------------------------------------------------------------------
    // Outputs.
    // ---------------------------------------------------------------------
    new CfnOutput(this, "ApiUrl", {
      value: httpApi.apiEndpoint,
      description: "Base URL of the Decision Architect HTTP API.",
    });

    new CfnOutput(this, "DecisionsTableName", {
      value: table.tableName,
      description: "DynamoDB decisions table name.",
    });

    new CfnOutput(this, "EvidenceBucketName", {
      value: evidenceBucket.bucketName,
      description: "S3 evidence-snapshot bucket name.",
    });
  }
}
