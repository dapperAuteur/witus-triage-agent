import "server-only";
import { Command } from "@langchain/langgraph";
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db/client";
import { submissions, triageRuns, triageAuditLog } from "@/db/schema";
import type { TriageRun } from "@/db/schema";
import { getCompiledTriageGraph } from "@/agent/graph";
import { withTriageSpan, markSpanError } from "@/lib/otel-tracing";
import { OtelLlmSpanHandler } from "@/lib/otel-llm-callback";
import { pingRunHeartbeat } from "@/lib/heartbeat";
import {
  ApprovalDecisionInputSchema,
  type ApprovalDecisionInput,
  type RawSubmission,
} from "@/agent/schemas";
import type { TriageState } from "@/agent/state";
import { failedSoftNodes, type FailSoftNode } from "@/agent/fail-soft";
import { actionIdempotencyKey } from "@/agent/idempotency";

/**
 * Triage run orchestration — the bridge between the HTTP routes and the graph.
 *
 *   startRun  — stores the submission, opens a `triage_runs` row, invokes the
 *               graph until it pauses at `human_approval`.
 *   resumeRun — resumes the paused thread with the operator's decision and
 *               runs it to a terminal node.
 *
 * The `triage_runs.id` doubles as the LangGraph `thread_id`: one run == one
 * durable thread, so a resume needs nothing but the run id.
 *
 * Audit-log rows are written here, after each `invoke()` resolves — never from
 * inside graph nodes, which stay pure (STYLEGUIDE §3).
 */

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Webhook body accepted by POST /api/triage/start (sent by WitUS Inbox). */
export const StartRunInputSchema = z.object({
  submissionId: z.string().optional(),
  source: z.string().min(1),
  formType: z.string().min(1),
  submitterEmail: z.string().email().optional(),
  submitterName: z.string().optional(),
  payload: z.record(z.string(), z.unknown()),
  priority: z.enum(["normal", "high"]).default("normal"),
  receivedAt: z.string().optional(),
  /**
   * W3C `traceparent` stored with the submission on the Inbox side and
   * forwarded here, so the triage run's spans join the submission's original
   * trace (witus plan 30 §7.2). Optional BY DESIGN: the Inbox-side branch may
   * not have merged yet, and older submissions never carried it. Format is
   * validated in lib/otel-tracing.ts, not here — a malformed value must
   * degrade to a fresh trace, never reject the webhook.
   */
  traceparent: z.string().optional(),
});
export type StartRunInput = z.infer<typeof StartRunInputSchema>;

/** Flatten a submission's jsonb payload into a single human-readable body. */
function flattenPayloadToBody(payload: Record<string, unknown>): string {
  const subject = typeof payload.subject === "string" ? payload.subject : "";
  const message = typeof payload.message === "string" ? payload.message : "";
  const combined = [subject, message].filter((s) => s.length > 0).join("\n\n");
  if (combined.length > 0) return combined;
  // Fall back to the whole payload minus internal markers.
  const visible = Object.fromEntries(
    Object.entries(payload).filter(([k]) => !k.startsWith("_")),
  );
  return JSON.stringify(visible);
}

/** Append an audit-log row. Best-effort — never throws into the caller. */
async function writeAudit(
  runId: string,
  event: string,
  payload?: Record<string, unknown>,
): Promise<void> {
  try {
    await getDb()
      .insert(triageAuditLog)
      .values({ runId, event, payload: payload ?? null });
  } catch (err) {
    const code = err instanceof Error ? err.name : "UnknownError";
    console.error("[triage] audit write failed event=%s err=%s", event, code);
  }
}

export interface StartRunResult {
  runId: string;
  status: TriageRun["status"];
  /**
   * LLM nodes that fell back to their fail-soft default. Non-empty means the
   * run reached the queue but is not healthy: no heartbeat, a `degraded`
   * audit row, and a "Needs attention" badge on the dashboard.
   */
  degraded: FailSoftNode[];
}

/** Store the submission, open a run, and drive the graph to the approval gate. */
export async function startRun(input: StartRunInput): Promise<StartRunResult> {
  const db = getDb();

  // 1. Upsert the submission into this app's own `submission` table.
  let submissionId = input.submissionId;
  const submissionValues = {
    source: input.source,
    formType: input.formType,
    submitterEmail: input.submitterEmail ?? null,
    submitterName: input.submitterName ?? null,
    payload: input.payload,
    priority: input.priority,
    receivedVia: "webhook" as const,
  };
  if (submissionId && UUID_RE.test(submissionId)) {
    await db
      .insert(submissions)
      .values({ id: submissionId, ...submissionValues })
      .onConflictDoNothing();
  } else {
    const inserted = await db
      .insert(submissions)
      .values(submissionValues)
      .returning({ id: submissions.id });
    submissionId = inserted[0].id;
  }

  // 2. Open the triage run. Its id is the LangGraph thread_id.
  const langsmithRunId = randomUUID();
  const opened = await db
    .insert(triageRuns)
    .values({ submissionId, status: "running", langsmithRunId })
    .returning({ id: triageRuns.id });
  const runId = opened[0].id;
  await writeAudit(runId, "started", { submissionId });

  // 3. Invoke the graph — it runs classify -> enrich -> propose, then pauses
  //    at the human_approval interrupt and returns.
  const rawSubmission: RawSubmission = {
    submissionId,
    productSlug: input.source,
    formType: input.formType,
    submittedAt: input.receivedAt ?? new Date().toISOString(),
    body: flattenPayloadToBody(input.payload),
    contactEmail: input.submitterEmail,
    contactName: input.submitterName,
    priority: input.priority,
  };
  // The Inbox may also stash the traceparent inside the payload under an
  // underscore key (underscore-prefixed keys are already treated as internal
  // markers by flattenPayloadToBody). Fallback, tolerated but not required —
  // the top-level field is the contract.
  const payloadTraceparent = input.payload["_traceparent"];
  const traceparent =
    input.traceparent ??
    (typeof payloadTraceparent === "string" ? payloadTraceparent : undefined);

  // Root span for the processing run. If the submission carries a stored
  // traceparent, this span joins the Inbox's trace (one submission = one
  // Honeycomb waterfall across services); otherwise it nests under this app's
  // own request span / starts fresh. Ids and enums only — no submission
  // content, per the PII rule in lib/otel-tracing.ts.
  return withTriageSpan(
    "triage.run",
    {
      traceparent,
      attributes: {
        "triage.run_id": runId,
        "triage.submission_id": submissionId,
        "triage.source": input.source,
        "triage.form_type": input.formType,
        "triage.priority": input.priority,
      },
    },
    async (span) => {
      const config = {
        configurable: { thread_id: runId },
        runId: langsmithRunId,
        // Propagated to the model.invoke() calls inside graph nodes by
        // @langchain/core's AsyncLocalStorage config propagation — one span
        // per LLM/provider attempt, nested under this run span.
        callbacks: [new OtelLlmSpanHandler(span)],
      };

      try {
        const graph = await getCompiledTriageGraph();
        await graph.invoke({ rawSubmission }, config);
        const state = (await graph.getState(config)).values as TriageState;

        await db
          .update(triageRuns)
          .set({
            status: "pending_approval",
            classification: state.classification,
            enrichment: state.enrichment,
            proposedAction: state.proposedAction,
            updatedAt: new Date(),
          })
          .where(eq(triageRuns.id, runId));

        if (state.classification) {
          await writeAudit(runId, "classified", {
            category: state.classification.category,
          });
          span.setAttribute("triage.category", state.classification.category);
        }
        if (state.enrichment) await writeAudit(runId, "enriched");
        if (state.proposedAction) {
          await writeAudit(runId, "proposed", {
            type: state.proposedAction.type,
          });
          span.setAttribute("triage.proposed_action", state.proposedAction.type);
        }
        span.setAttribute("triage.status", "pending_approval");

        // A run whose classify / propose / draft fell back to its fail-soft
        // default is in the queue but is NOT healthy (guardrail gap W2): the
        // operator is looking at a default, not the agent's work. Record it
        // and keep the heartbeat silent, so a provider outage (or a broken
        // fallback chain) trips the dead-run alarm instead of looking fine.
        const degraded = failedSoftNodes(state);
        if (degraded.length > 0) {
          await writeAudit(runId, "degraded", { nodes: degraded });
          span.setAttribute("triage.degraded", degraded.join(","));
          console.error(
            "[triage] run degraded run=%s nodes=%s",
            runId,
            degraded.join(","),
          );
        } else {
          // Better Stack heartbeat: healthy processing runs ONLY. A missed
          // heartbeat is the dead-run alarm, so failure and degraded paths
          // stay silent. Never throws; costs at most its short timeout.
          await pingRunHeartbeat();
        }

        return { runId, status: "pending_approval", degraded };
      } catch (err) {
        const message = err instanceof Error ? err.message : "unknown error";
        await db
          .update(triageRuns)
          .set({ status: "failed", updatedAt: new Date() })
          .where(eq(triageRuns.id, runId));
        await writeAudit(runId, "failed", { stage: "start", message });
        span.setAttribute("triage.status", "failed");
        markSpanError(span, err);
        return { runId, status: "failed", degraded: [] };
      }
    },
  );
}

/** Audit value when no signed-in identity reached the decision. */
export const UNKNOWN_DECIDER = "unknown: no session identity at decision time";

/**
 * Resume a paused run with the operator's decision and run it to the end.
 *
 * `decidedBy` is the signed-in operator's email from the session (the routes
 * pass `getOperatorEmail()`); it is written to the audit rows so every
 * approval, edit and rejection names who made it. A missing identity is
 * recorded as `UNKNOWN_DECIDER`, never left blank.
 */
export async function resumeRun(
  runId: string,
  decisionInput: ApprovalDecisionInput,
  decidedBy: string | null,
): Promise<TriageRun> {
  const decider = decidedBy && decidedBy.trim().length > 0 ? decidedBy : UNKNOWN_DECIDER;
  if (!UUID_RE.test(runId)) {
    throw new TriageRunError("not_found", "Run not found.");
  }
  const decision = ApprovalDecisionInputSchema.parse(decisionInput);
  const db = getDb();

  const existing = await db
    .select()
    .from(triageRuns)
    .where(eq(triageRuns.id, runId))
    .limit(1);
  const run = existing[0];
  if (!run) {
    throw new TriageRunError("not_found", "Run not found.");
  }
  // Idempotency gate — only a run still waiting can be decided.
  if (run.status !== "pending_approval") {
    throw new TriageRunError(
      "conflict",
      `Run is already '${run.status}'; it cannot be decided again.`,
    );
  }

  // Atomic claim (guardrail gap W4). The check above is a read; two approvals
  // (a double click, a retry, two tabs) can both pass it. This conditional
  // update lets exactly one of them move the run out of `pending_approval`
  // before anything runs. It also survives a crash: a run that dies mid-
  // execute stays `approved` (not `pending_approval`), so it cannot be
  // approved again and text twice. A stuck `approved` run stays in the queue
  // with a warning for the operator to check by hand.
  const rejecting = decision.decision === "rejected";
  const claimed = await db
    .update(triageRuns)
    .set({ status: rejecting ? "rejected" : "approved", updatedAt: new Date() })
    .where(and(eq(triageRuns.id, runId), eq(triageRuns.status, "pending_approval")))
    .returning({ id: triageRuns.id });
  if (claimed.length === 0) {
    throw new TriageRunError(
      "conflict",
      "Run was already decided by another request; it cannot be decided again.",
    );
  }
  const actionType = run.proposedAction?.type ?? "no_action";
  await writeAudit(runId, "claimed", {
    decision: decision.decision,
    decidedBy: decider,
    action: actionType,
    idempotencyKey: rejecting ? undefined : actionIdempotencyKey(runId, actionType),
  });

  // Fresh trace by design: the operator decision lands hours after the start
  // run, and an hours-long trace is useless in Honeycomb. The shared
  // `triage.run_id` attribute is the join key back to the start-run trace.
  return withTriageSpan(
    "triage.resume",
    {
      attributes: {
        "triage.run_id": runId,
        "triage.decision": decision.decision,
      },
    },
    async (span) => {
      const config = {
        configurable: { thread_id: runId },
        callbacks: [new OtelLlmSpanHandler(span)],
      };

      try {
        const graph = await getCompiledTriageGraph();
        await graph.invoke(new Command({ resume: decision }), config);
        const state = (await graph.getState(config)).values as TriageState;

        const rejected = decision.decision === "rejected";
        const failed = state.execution?.result === "failed";
        const status: TriageRun["status"] = rejected
          ? "rejected"
          : failed
            ? "failed"
            : "executed";

        const updated = await db
          .update(triageRuns)
          .set({
            status,
            approval: state.approval,
            execution: state.execution,
            updatedAt: new Date(),
          })
          .where(eq(triageRuns.id, runId))
          .returning();

        await writeAudit(runId, rejected ? "rejected" : "executed", {
          decision: decision.decision,
          decidedBy: decider,
          result: state.execution?.result,
        });
        span.setAttribute("triage.status", status);
        return updated[0];
      } catch (err) {
        const message = err instanceof Error ? err.message : "unknown error";
        const updated = await db
          .update(triageRuns)
          .set({ status: "failed", updatedAt: new Date() })
          .where(eq(triageRuns.id, runId))
          .returning();
        await writeAudit(runId, "failed", {
          stage: "resume",
          decision: decision.decision,
          decidedBy: decider,
          message,
        });
        span.setAttribute("triage.status", "failed");
        markSpanError(span, err);
        return updated[0];
      }
    },
  );
}

/** A typed error so routes can map to the right HTTP status. */
export class TriageRunError extends Error {
  constructor(
    public readonly kind: "not_found" | "conflict",
    message: string,
  ) {
    super(message);
    this.name = "TriageRunError";
  }
}
