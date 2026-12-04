/**
 * Zod schemas for the triage agent's state payloads.
 *
 * This file imports ONLY `zod` — no LangGraph, no DB. That keeps it safe to
 * import from both `agent/state.ts` (which adds LangGraph) and `db/schema.ts`
 * (read by drizzle-kit, which must not pull heavy deps).
 *
 * The LLM structured-output schemas and the DB jsonb column types are both
 * derived from here, so a runtime schema and its compile-time type cannot
 * drift (STYLEGUIDE §3).
 */
import { z } from "zod";

/* ------------------------------------------------------------------ */
/* Raw submission — adapted from the WitUS Inbox `submission` row.      */
/* The real message text lives inside the `payload` jsonb; the agent    */
/* derives a flat `body` string from it. `source` becomes `productSlug`.*/
/* ------------------------------------------------------------------ */

export const RawSubmissionSchema = z.object({
  /** WitUS Inbox `submission.id`. */
  submissionId: z.string(),
  /** Inbox `submission.source` — e.g. "witus-online", "flashlearnai". */
  productSlug: z.string(),
  /** Inbox `submission.form_type` — e.g. "contact-form", "bvc-feedback". */
  formType: z.string(),
  /** ISO timestamp — Inbox `submission.received_at`. */
  submittedAt: z.string(),
  /** Flattened human-readable text derived from `submission.payload`. */
  body: z.string(),
  contactEmail: z.string().optional(),
  contactName: z.string().optional(),
  priority: z.enum(["normal", "high"]),
});
export type RawSubmission = z.infer<typeof RawSubmissionSchema>;

/* ------------------------------------------------------------------ */
/* Classification — output of the `classify` node (LLM, structured).   */
/* ------------------------------------------------------------------ */

export const TRIAGE_CATEGORIES = [
  "support_question",
  "bug_report",
  "feature_request",
  "billing_issue",
  "abuse",
  "spam",
  "other",
] as const;

export type TriageCategory = (typeof TRIAGE_CATEGORIES)[number];

/**
 * The only categories that may text the operator (`escalate_sms`). A text is
 * the one action that reaches a phone, so the model does not get to choose it
 * for anything else, however the submission is worded: any other category's
 * `escalate_sms` proposal becomes a draft for a person (`agent/nodes/propose.ts`),
 * and `execute` refuses one that slips through. Guardrail gap W3, task 21;
 * the same rule as the Guardrail Lab's template 5.
 */
export const SMS_ESCALATION_CATEGORIES = [
  "billing_issue",
  "abuse",
] as const satisfies readonly TriageCategory[];

/** True when `category` may use `escalate_sms`. */
export function smsEscalationAllowed(category: string | undefined): boolean {
  return (SMS_ESCALATION_CATEGORIES as readonly string[]).includes(category ?? "");
}

export const ClassificationSchema = z.object({
  category: z.enum(TRIAGE_CATEGORIES),
  /** Model's self-reported confidence, 0–1. */
  confidence: z.number().min(0).max(1),
  /** One or two sentences explaining the category choice. */
  rationale: z.string(),
});
export type Classification = z.infer<typeof ClassificationSchema>;

/* ------------------------------------------------------------------ */
/* Enrichment — output of the `enrich` node (deterministic, tools).    */
/* ------------------------------------------------------------------ */

/** One prior submission from the same contact — `searchPastSubmissions` output. */
export const PastSubmissionSummarySchema = z.object({
  id: z.string(),
  summary: z.string(),
  /** ISO timestamp of when the prior submission was received. */
  date: z.string(),
});
export type PastSubmissionSummary = z.infer<typeof PastSubmissionSummarySchema>;

/** Traffic-light health of a product. */
export const ProductHealthSchema = z.enum(["green", "yellow", "red"]);
export type ProductHealth = z.infer<typeof ProductHealthSchema>;

/** Full `getProductStatus` tool output — the health plus a human-readable note. */
export const ProductStatusSchema = z.object({
  status: ProductHealthSchema,
  note: z.string(),
});
export type ProductStatus = z.infer<typeof ProductStatusSchema>;

/** How long the contact has been around, inferred from past-submission count. */
export const CustomerTenureSchema = z.enum(["new", "returning", "longtime"]);
export type CustomerTenure = z.infer<typeof CustomerTenureSchema>;

export const EnrichmentSchema = z.object({
  pastSubmissions: z.array(PastSubmissionSummarySchema),
  productStatus: ProductHealthSchema,
  customerTenure: CustomerTenureSchema,
});
export type Enrichment = z.infer<typeof EnrichmentSchema>;

/* ------------------------------------------------------------------ */
/* Proposed action — output of the `propose` node (LLM, structured).   */
/* ------------------------------------------------------------------ */

export const ACTION_TYPES = [
  "auto_reply",
  "draft_for_human",
  "escalate_sms",
  "file_in_kb",
  "mark_spam",
  "no_action",
] as const;

export const ProposedActionSchema = z.object({
  type: z.enum(ACTION_TYPES),
  /** Action-specific data — kept permissive; validated by each executor. */
  payload: z.record(z.string(), z.unknown()),
  reasoning: z.string(),
});
export type ProposedAction = z.infer<typeof ProposedActionSchema>;

/* ------------------------------------------------------------------ */
/* Approval — the operator's decision, supplied via the HITL resume.   */
/* ------------------------------------------------------------------ */

export const ApprovalSchema = z.object({
  decision: z.enum(["approved", "rejected", "edited"]),
  editedPayload: z.record(z.string(), z.unknown()).optional(),
  operatorNote: z.string().optional(),
  decidedAt: z.string(),
});
export type Approval = z.infer<typeof ApprovalSchema>;

/**
 * The operator's decision as supplied to resume the graph — an `Approval`
 * without `decidedAt` (the `human_approval` node stamps that on resume). This
 * is the value carried by `new Command({ resume: ... })`.
 */
export const ApprovalDecisionInputSchema = ApprovalSchema.omit({
  decidedAt: true,
});
export type ApprovalDecisionInput = z.infer<typeof ApprovalDecisionInputSchema>;

/* ------------------------------------------------------------------ */
/* Execution — output of the `execute` / `log_rejection` nodes.        */
/* ------------------------------------------------------------------ */

export const ExecutionSchema = z.object({
  executedAt: z.string(),
  result: z.enum(["success", "failed"]),
  errorMessage: z.string().optional(),
  /**
   * For `escalate_sms` only: what the SMS provider said. `sent` carries the
   * provider's message id; `duplicate` means an earlier attempt with the same
   * idempotency key already sent it; `dry_run` means nothing was sent (no key
   * outside production) and the result is `failed`, never `success`.
   */
  delivery: z.enum(["sent", "duplicate", "dry_run"]).optional(),
  providerMessageId: z.string().optional(),
  /** Per run and action (agent/idempotency.ts); sent as X-Request-Id. */
  idempotencyKey: z.string().optional(),
});
export type Execution = z.infer<typeof ExecutionSchema>;
