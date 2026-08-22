import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";

/** Writes raw evidence snapshots to S3 under a deterministic per-decision key. */
export interface SnapshotWriter {
  /**
   * Persists the raw per-school Scorecard responses for a decision and returns
   * the S3 object key. The key is deterministic (`evidence/<decisionId>.json`),
   * so re-running for the same decision overwrites the same object.
   */
  putSnapshot(
    decisionId: string,
    rawById: Record<string, unknown>,
  ): Promise<string>;
}

/** Deterministic S3 key for a decision's evidence snapshot. */
function snapshotKey(decisionId: string): string {
  return `evidence/${decisionId}.json`;
}

/**
 * Factory for the evidence snapshot writer. The S3 client is injected so tests
 * can supply a mocked client; no client is constructed at module load time.
 */
export function makeSnapshotWriter(
  s3Client: S3Client,
  bucket: string,
): SnapshotWriter {
  return {
    async putSnapshot(decisionId, rawById) {
      const key = snapshotKey(decisionId);
      await s3Client.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: key,
          Body: JSON.stringify(rawById, null, 2),
          ContentType: "application/json",
        }),
      );
      return key;
    },
  };
}
