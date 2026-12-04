/**
 * `escalateSms` tool.
 *
 * Texts the operator about a submission that needs attention now. Used by the
 * `execute` node for an approved `escalate_sms` action. Wraps the ecosystem
 * Mobile Text Alerts integration (`lib/sms.ts`).
 *
 * This tool has a side effect (it sends a message) — it must only run from the
 * `execute` node, after operator approval.
 */
import { tool } from "@langchain/core/tools";
import { z } from "zod";
import { sendSms, type SmsStatus } from "@/lib/sms";

export const EscalateSmsInputSchema = z.object({
  message: z.string().min(1).describe("The SMS body to send to the operator."),
  reason: z
    .string()
    .describe("Why this submission is being escalated (for the audit trail)."),
  idempotencyKey: z
    .string()
    .regex(/^[A-Za-z0-9]{1,64}$/)
    .describe(
      "Per run and action (agent/idempotency.ts). Sent to the SMS provider as " +
        "X-Request-Id so a retried approval cannot text twice.",
    ),
});

export type EscalateSmsInput = z.infer<typeof EscalateSmsInputSchema>;

export interface EscalateSmsResult {
  /** True only when the provider returned a message id for a new send. */
  success: boolean;
  status: SmsStatus;
  messageId?: string;
  /** Error code or reason when not sent. */
  detail?: string;
}

/** The tool implementation, exported separately for typed direct calls + tests. */
export async function runEscalateSms({
  message,
  idempotencyKey,
}: EscalateSmsInput): Promise<EscalateSmsResult> {
  const result = await sendSms({ text: message, requestId: idempotencyKey });
  return {
    success: result.ok,
    status: result.status,
    messageId: result.messageId,
    detail: result.detail,
  };
}

export const escalateSms = tool(runEscalateSms, {
  name: "escalate_sms",
  description:
    "Send an SMS alert to the operator about an urgent submission. Returns " +
    "{ success, status, messageId?, detail? }. Side-effecting — execute-node use only.",
  schema: EscalateSmsInputSchema,
});
