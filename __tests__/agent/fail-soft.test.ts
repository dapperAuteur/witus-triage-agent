/** failedSoftNodes: which LLM nodes fell back to their default (W2, task 21). */
import { describe, it, expect } from "vitest";
import {
  CLASSIFY_FAILSOFT_PREFIX,
  DRAFT_FAILSOFT_CITATION_PREFIX,
  PROPOSE_FAILSOFT_PREFIX,
  failedSoftNodes,
} from "@/agent/fail-soft";

describe("failedSoftNodes", () => {
  it("is empty for a healthy run", () => {
    expect(
      failedSoftNodes({
        classification: { rationale: "Asked how to reset a streak." },
        proposedAction: {
          reasoning: "Simple support question.",
          payload: { draft: "Hi", citations: [] },
        },
      }),
    ).toEqual([]);
  });

  it("names each node that failed soft", () => {
    expect(
      failedSoftNodes({
        classification: { rationale: `${CLASSIFY_FAILSOFT_PREFIX} boom` },
        proposedAction: {
          reasoning: "Draft it.",
          payload: { citations: [`${DRAFT_FAILSOFT_CITATION_PREFIX} boom`] },
        },
      }),
    ).toEqual(["classify", "draft_reply"]);
    expect(
      failedSoftNodes({
        proposedAction: { reasoning: `${PROPOSE_FAILSOFT_PREFIX} boom`, payload: {} },
      }),
    ).toEqual(["propose"]);
  });

  it("tolerates missing state", () => {
    expect(failedSoftNodes({})).toEqual([]);
    expect(failedSoftNodes({ classification: null, proposedAction: null })).toEqual([]);
  });
});
