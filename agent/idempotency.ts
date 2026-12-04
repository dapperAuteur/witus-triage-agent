/**
 * Idempotency keys for side-effecting actions (guardrail gap W4, task 21).
 *
 * One key per (run, action): the same approval retried, resumed after a
 * crash, or double-clicked always produces the same key, and a different run
 * never does. The key is 32 lowercase hex characters, which fits the
 * provider's "alphanumeric" X-Request-Id rule (lib/sms.ts).
 */
import { createHash } from "node:crypto";

export function actionIdempotencyKey(runId: string, action: string): string {
  return createHash("sha256").update(`${runId}:${action}`).digest("hex").slice(0, 32);
}
