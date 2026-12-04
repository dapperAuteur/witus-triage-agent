/**
 * execute + escalate_sms: one idempotency key per run and action, and only a
 * provider message id counts as sent (guardrail gaps W4 + W5, task 21).
 * `sendSms` is a spy, so no text is sent.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { execute } from "@/agent/nodes/execute";
import { actionIdempotencyKey } from "@/agent/idempotency";
import type { TriageState } from "@/agent/state";
import type { SmsResult } from "@/lib/sms";

const sendSms = vi.fn<(args: { text: string; requestId?: string }) => Promise<SmsResult>>();
vi.mock("@/lib/sms", () => ({
  sendSms: (args: { text: string; requestId?: string }) => sendSms(args),
}));

const RUN_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const RUN_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

function makeState(): TriageState {
  return {
    rawSubmission: {
      submissionId: "sms-test",
      productSlug: "flashlearnai",
      formType: "contact-form",
      submittedAt: new Date().toISOString(),
      body: "I was charged twice.",
      priority: "high",
    },
    classification: { category: "billing_issue", confidence: 0.9, rationale: "Double charge." },
    enrichment: undefined,
    proposedAction: {
      type: "escalate_sms",
      payload: { message: "WitUS triage: billing_issue on flashlearnai needs attention." },
      reasoning: "Billing problem.",
    },
    approval: { decision: "approved", decidedAt: new Date().toISOString() },
    execution: undefined,
  };
}

const config = (runId?: string) => ({ configurable: runId ? { thread_id: runId } : {} });

describe("execute: escalate_sms", () => {
  beforeEach(() => sendSms.mockReset());

  it("derives one stable key per run and action", () => {
    const a = actionIdempotencyKey(RUN_A, "escalate_sms");
    expect(a).toMatch(/^[0-9a-f]{32}$/);
    expect(actionIdempotencyKey(RUN_A, "escalate_sms")).toBe(a);
    expect(actionIdempotencyKey(RUN_B, "escalate_sms")).not.toBe(a);
    expect(actionIdempotencyKey(RUN_A, "file_in_kb")).not.toBe(a);
  });

  it("sends the run's key, and a retry of the same run sends the same key", async () => {
    sendSms.mockResolvedValue({ ok: true, status: "sent", messageId: "mta-1" });
    const first = await execute(makeState(), config(RUN_A));
    const second = await execute(makeState(), config(RUN_A));

    const key = actionIdempotencyKey(RUN_A, "escalate_sms");
    expect(sendSms.mock.calls.map(([args]) => args.requestId)).toEqual([key, key]);
    expect(first.execution).toMatchObject({
      result: "success",
      delivery: "sent",
      providerMessageId: "mta-1",
      idempotencyKey: key,
    });
    expect(second.execution?.idempotencyKey).toBe(key);
  });

  it("refuses to send without a run id", async () => {
    const update = await execute(makeState(), config());
    expect(update.execution?.result).toBe("failed");
    expect(sendSms).not.toHaveBeenCalled();
  });

  it("reports a dry run as failed, never success", async () => {
    sendSms.mockResolvedValue({ ok: false, status: "dry_run", detail: "dry-run" });
    const update = await execute(makeState(), config(RUN_A));
    expect(update.execution).toMatchObject({ result: "failed", delivery: "dry_run" });
    expect(update.execution?.errorMessage).toMatch(/Dry run: no text was sent/);
  });

  it("fails when the provider gives no message id", async () => {
    sendSms.mockResolvedValue({ ok: false, status: "failed", detail: "mta-no-message-id" });
    const update = await execute(makeState(), config(RUN_A));
    expect(update.execution?.result).toBe("failed");
    expect(update.execution?.errorMessage).toMatch(/mta-no-message-id/);
  });

  it("treats a provider duplicate as no new text, not a second send", async () => {
    sendSms.mockResolvedValue({ ok: false, status: "duplicate", detail: "duplicate-suppressed" });
    const update = await execute(makeState(), config(RUN_A));
    expect(update.execution).toMatchObject({ result: "success", delivery: "duplicate" });
    expect(update.execution?.providerMessageId).toBeUndefined();
  });
});
