/**
 * resumeRun records who decided in the audit row (task 21). Fake db + graph.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const RUN_ID = "33333333-3333-4333-8333-333333333333";
const audit: Array<{ event: string; payload: Record<string, unknown> }> = [];

function chain(rows: unknown[], onValues?: (v: unknown) => void): unknown {
  const result = Promise.resolve(rows);
  return new Proxy(result, {
    get(target, prop) {
      if (prop === "then" || prop === "catch" || prop === "finally") {
        const method = target[prop as "then"] as (...a: unknown[]) => unknown;
        return method.bind(target);
      }
      return (arg: unknown) => {
        if (prop === "values") onValues?.(arg);
        return chain(rows, onValues);
      };
    },
  });
}

vi.mock("@/db/client", () => ({
  getDb: () => ({
    select: () =>
      chain([
        {
          id: RUN_ID,
          status: "pending_approval",
          proposedAction: { type: "file_in_kb", payload: {}, reasoning: "x" },
        },
      ]),
    update: () => chain([{ id: RUN_ID }]),
    insert: () =>
      chain([], (v) => audit.push(v as { event: string; payload: Record<string, unknown> })),
  }),
}));
vi.mock("@/agent/graph", () => ({
  getCompiledTriageGraph: async () => ({
    invoke: async () => undefined,
    getState: async () => ({ values: { execution: { executedAt: "now", result: "success" } } }),
  }),
}));

describe("resumeRun records the decider", () => {
  beforeEach(() => {
    audit.length = 0;
  });

  it("writes the operator's email on the executed row", async () => {
    const { resumeRun } = await import("@/lib/triage-runner");
    await resumeRun(RUN_ID, { decision: "approved" }, "operator@example.com");
    const row = audit.find((a) => a.event === "executed");
    expect(row?.payload).toMatchObject({ decision: "approved", decidedBy: "operator@example.com" });
  });

  it("writes it on a rejection too", async () => {
    const { resumeRun } = await import("@/lib/triage-runner");
    await resumeRun(RUN_ID, { decision: "rejected" }, "operator@example.com");
    const row = audit.find((a) => a.event === "rejected");
    expect(row?.payload.decidedBy).toBe("operator@example.com");
  });

  it("says so plainly when there is no identity", async () => {
    const { resumeRun, UNKNOWN_DECIDER } = await import("@/lib/triage-runner");
    await resumeRun(RUN_ID, { decision: "approved" }, null);
    const row = audit.find((a) => a.event === "executed");
    expect(row?.payload.decidedBy).toBe(UNKNOWN_DECIDER);
  });
});
