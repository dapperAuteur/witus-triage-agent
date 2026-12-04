/**
 * resumeRun: an atomic claim lets exactly one approval run the action
 * (guardrail gap W4, task 21). The database and graph are fakes.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const RUN_ID = "22222222-2222-4222-8222-222222222222";
let selectRows: unknown[] = [];
let claimRows: unknown[] = [];
const invoke = vi.fn(async () => undefined);
const audit: Array<{ event: string; payload: unknown }> = [];

function chain(rows: () => unknown[], onValues?: (v: unknown) => void): unknown {
  const result = Promise.resolve().then(rows);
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

let updates = 0;
vi.mock("@/db/client", () => ({
  getDb: () => ({
    select: () => chain(() => selectRows),
    // First update is the claim; later ones are the final status write.
    update: () => {
      updates += 1;
      return chain(() => (updates === 1 ? claimRows : [{ id: RUN_ID }]));
    },
    insert: () =>
      chain(
        () => [],
        (v) => audit.push(v as { event: string; payload: unknown }),
      ),
  }),
}));
vi.mock("@/agent/graph", () => ({
  getCompiledTriageGraph: async () => ({
    invoke,
    getState: async () => ({
      values: { execution: { executedAt: "now", result: "success" } },
    }),
  }),
}));

const pendingRun = {
  id: RUN_ID,
  status: "pending_approval",
  proposedAction: { type: "escalate_sms", payload: {}, reasoning: "x" },
};

describe("resumeRun claim", () => {
  beforeEach(() => {
    invoke.mockClear();
    audit.length = 0;
    updates = 0;
  });

  it("runs the graph once the claim succeeds, and records the key", async () => {
    selectRows = [pendingRun];
    claimRows = [{ id: RUN_ID }];
    const { resumeRun } = await import("@/lib/triage-runner");
    await resumeRun(RUN_ID, { decision: "approved" }, "operator@example.com");

    expect(invoke).toHaveBeenCalledTimes(1);
    const claimed = audit.find((a) => a.event === "claimed");
    expect(claimed?.payload).toMatchObject({
      decision: "approved",
      decidedBy: "operator@example.com",
      action: "escalate_sms",
    });
    expect((claimed?.payload as { idempotencyKey: string }).idempotencyKey).toMatch(
      /^[0-9a-f]{32}$/,
    );
  });

  it("refuses a second approval that lost the race, without running anything", async () => {
    selectRows = [pendingRun]; // both requests read pending_approval
    claimRows = []; // but the other one claimed it first
    const { resumeRun } = await import("@/lib/triage-runner");
    await expect(resumeRun(RUN_ID, { decision: "approved" }, "operator@example.com")).rejects.toMatchObject({
      kind: "conflict",
    });
    expect(invoke).not.toHaveBeenCalled();
  });

  it("refuses to approve a run left 'approved' by a crash", async () => {
    selectRows = [{ ...pendingRun, status: "approved" }];
    const { resumeRun } = await import("@/lib/triage-runner");
    await expect(resumeRun(RUN_ID, { decision: "approved" }, "operator@example.com")).rejects.toMatchObject({
      kind: "conflict",
    });
    expect(invoke).not.toHaveBeenCalled();
  });
});
