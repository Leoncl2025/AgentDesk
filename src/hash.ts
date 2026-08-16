import crypto from "node:crypto";

/**
 * Content fingerprint used for optimistic locking.
 *
 * Writers and indexers must use the same implementation. Otherwise, consumers
 * receive mismatched hashes and every save appears to conflict.
 */
export function hashOf(content: string): string {
  return crypto.createHash("sha256").update(content, "utf8").digest("hex").slice(0, 16);
}
