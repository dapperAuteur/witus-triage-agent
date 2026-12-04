/**
 * `execute` node — runs the approved action.
 *
 * Reached only after `human_approval` records an `approved` or `edited`
 * decision, so by construction nothing here runs without operator approval.
 * This is one of the two nodes allowed side effects.
 *
 * When the operator edited the proposal, `approval.editedPayload` takes
 * precedence over the original `proposedAction.payload`.
 *
 * Every branch is wrapped so a failure becomes `execution.result === "failed"`
 * with a message, rather than crashing the graph.
 */
import type { LangGraphRunnableConfig } from "@langchain/langgraph";
import { escalateSms } from "../tools/escalateSms";
import { actionIdempotencyKey } from "../idempotency";
import { tagAndFile } from "../tools/tagAndFile";
import { smsEscalationAllowed, type Execution } from "../schemas";
import type { TriageState, TriageStateUpdate } from "../state";

function asString(value: unknown, fallback: string): string {
  return typeof value === "string" && value.length > 0 ? value : fallback;
}

/** The run id: the LangGraph thread id, which is `triage_runs.id`. */
function runIdFrom(config: LangGraphRunnableConfig | undefined): string | undefined {
  const id = config?.configurable?.thread_id;
  return typeof id === "string" && id.length > 0 ? id : undefined;
}

export async function execute(
  state: TriageState,
  config?: LangGraphRunnableConfig,
): Promise<TriageStateUpdate> {
  const executedAt = new Date().toISOString();
  const { proposedAction, approval, rawSubmission } = state;

  if (!proposedAction) {
    return {
      execution: {
        executedAt,
        result: "failed",
        errorMessage: "No proposed action to execute.",
      },
    };
  }

  // Operator edits win over the original proposal payload.
  const payload =
    approval?.decision === "edited" && approval.editedPayload
      ? approval.editedPayload
      : proposedAction.payload;

  try {
    switch (proposedAction.type) {
      case "escalate_sms": {
        // Defense in depth for W3: propose already turns a disallowed
        // escalate_sms into a draft, but a run proposed before that rule
        // shipped (or a tampered checkpoint) must still not send a text.
        const category = state.classification?.category;
        if (!smsEscalationAllowed(category)) {
          throw new Error(
            `Refused: escalate_sms is not allowed for category "${category ?? "unknown"}". No text was sent.`,
          );
        }
        // W4: one idempotency key per run and action. The runner's atomic
        // claim (lib/triage-runner.ts) stops a second approval from reaching
        // here; the key, sent as X-Request-Id, makes the provider refuse a
        // second send if one ever does.
        const runId = runIdFrom(config);
        if (!runId) {
          throw new Error(
            "Refused: no run id, so no idempotency key. No text was sent.",
          );
        }
        const idempotencyKey = actionIdempotencyKey(runId, "escalate_sms");
        const result = await escalateSms.invoke({
          message: asString(
            payload.message,
            `WitUS triage: ${rawSubmission.productSlug} needs attention.`,
          ),
          reason: asString(payload.reason, proposedAction.reasoning),
          idempotencyKey,
        });
        const base: Pick<Execution, "executedAt" | "idempotencyKey"> = {
          executedAt,
          idempotencyKey,
        };
        if (result.status === "sent" && result.success && result.messageId) {
          return {
            execution: {
              ...base,
              result: "success",
              delivery: "sent",
              providerMessageId: result.messageId,
            },
          };
        }
        if (result.status === "duplicate") {
          return {
            execution: {
              ...base,
              result: "success",
              delivery: "duplicate",
              errorMessage:
                "No new text: the SMS provider says an earlier attempt with this key already sent it.",
            },
          };
        }
        if (result.status === "dry_run") {
          return {
            execution: {
              ...base,
              result: "failed",
              delivery: "dry_run",
              errorMessage:
                "Dry run: no text was sent (MOBILE_TEXT_ALERTS_API_KEY or recipients not set outside production).",
            },
          };
        }
        throw new Error(`SMS escalation failed (${result.detail ?? "no message id"})`);
      }

      case "file_in_kb": {
        const result = await tagAndFile.invoke({
          submissionId: rawSubmission.submissionId,
          tags: Array.isArray(payload.suggestedTags)
            ? payload.suggestedTags.map(String)
            : [],
          folder: asString(payload.folder, "uncategorized"),
        });
        if (!result.success) {
          throw new Error("Could not file the submission (not found).");
        }
        break;
      }

      case "mark_spam": {
        const result = await tagAndFile.invoke({
          submissionId: rawSubmission.submissionId,
          tags: ["spam"],
          folder: "spam",
        });
        if (!result.success) {
          throw new Error("Could not file the submission as spam (not found).");
        }
        break;
      }

      case "auto_reply":
      case "draft_for_human":
        // v1: the drafted reply lives on the proposal for the operator (and,
        // ultimately, WitUS Inbox) to send. No reply-send integration here.
        break;

      case "no_action":
        break;
    }

    return { execution: { executedAt, result: "success" } };
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : "unknown error";
    return { execution: { executedAt, result: "failed", errorMessage } };
  }
}
