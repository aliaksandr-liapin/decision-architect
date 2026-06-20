import { describe, it, expect, beforeEach } from "vitest";
import { mockClient } from "aws-sdk-client-mock";
import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";
import { makeSnapshotWriter } from "./snapshot.js";

const s3Mock = mockClient(S3Client);

const BUCKET = "evidence-bucket";
const DECISION_ID = "550e8400-e29b-41d4-a716-446655440000";

const rawById = {
  "110635": { id: "110635", results: [{ raw: true }] },
  "243744": { id: "243744", results: [{ raw: false }] },
};

describe("makeSnapshotWriter", () => {
  beforeEach(() => {
    s3Mock.reset();
  });

  it("writes the raw evidence as pretty JSON to the deterministic key and returns it", async () => {
    s3Mock.on(PutObjectCommand).resolves({});
    const writer = makeSnapshotWriter(new S3Client({}), BUCKET);

    const key = await writer.putSnapshot(DECISION_ID, rawById);

    expect(key).toBe(`evidence/${DECISION_ID}.json`);

    const calls = s3Mock.commandCalls(PutObjectCommand);
    expect(calls).toHaveLength(1);
    expect(calls[0].args[0].input).toEqual({
      Bucket: BUCKET,
      Key: `evidence/${DECISION_ID}.json`,
      Body: JSON.stringify(rawById, null, 2),
      ContentType: "application/json",
    });
  });

  it("uses the same deterministic key when re-run for the same decisionId", async () => {
    s3Mock.on(PutObjectCommand).resolves({});
    const writer = makeSnapshotWriter(new S3Client({}), BUCKET);

    const first = await writer.putSnapshot(DECISION_ID, rawById);
    const second = await writer.putSnapshot(DECISION_ID, { changed: true });

    expect(first).toBe(`evidence/${DECISION_ID}.json`);
    expect(second).toBe(first);

    const calls = s3Mock.commandCalls(PutObjectCommand);
    expect(calls).toHaveLength(2);
    expect(calls[0].args[0].input.Key).toBe(`evidence/${DECISION_ID}.json`);
    expect(calls[1].args[0].input.Key).toBe(`evidence/${DECISION_ID}.json`);
  });
});
