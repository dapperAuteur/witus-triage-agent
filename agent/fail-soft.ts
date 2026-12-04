/**
 * Fail-soft markers and the check that reads them.
 *
 * classify, propose, and draftReply never throw: on any error they return a
 * safe default (an `other` / confidence-0 classification, a `no_action`
 * proposal, a "write this manually" draft) so the graph still reaches the
 * operator. That keeps the queue moving, but a run that failed soft is NOT a
 * healthy run: the operator is looking at a default, not the agent's work.
 * `failedSoftNodes` lets the runner (no heartbeat, a `degraded` audit row) and
 * the dashboard (a "Needs attention" badge) tell the two apart.
 *
 * Pure, with no imports, so client components can use it.
 */

/**
 * Prefix the classify catch block writes into `rationale`. The accuracy eval
 * matches on it to tell an infrastructure failure from a real
 * misclassification. No trailing space; the template literal adds it.
 */
export const CLASSIFY_FAILSOFT_PREFIX =
  'Classification failed; defaulted to "other".';

/** Prefix the propose catch block writes into `reasoning`. */
export const PROPOSE_FAILSOFT_PREFIX = "Proposal failed; defaulted to no_action.";

/** Prefix the draftReply catch block writes into its one citation. */
export const DRAFT_FAILSOFT_CITATION_PREFIX = "draft_reply error:";

export type FailSoftNode = "classify" | "propose" | "draft_reply";

interface FailSoftView {
  classification?: { rationale: string } | null;
  proposedAction?: {
    reasoning: string;
    payload: Record<string, unknown>;
  } | null;
}

/** Which LLM nodes fell back to their fail-soft default in this run. */
export function failedSoftNodes(state: FailSoftView): FailSoftNode[] {
  const nodes: FailSoftNode[] = [];
  if (state.classification?.rationale.startsWith(CLASSIFY_FAILSOFT_PREFIX)) {
    nodes.push("classify");
  }
  const action = state.proposedAction;
  if (action?.reasoning.startsWith(PROPOSE_FAILSOFT_PREFIX)) {
    nodes.push("propose");
  }
  const citations = action?.payload.citations;
  if (
    Array.isArray(citations) &&
    citations.some(
      (c) => typeof c === "string" && c.startsWith(DRAFT_FAILSOFT_CITATION_PREFIX),
    )
  ) {
    nodes.push("draft_reply");
  }
  return nodes;
}
