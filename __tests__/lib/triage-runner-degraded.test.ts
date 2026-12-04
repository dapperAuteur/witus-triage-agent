/**
 * startRun: a fail-soft run is not reported as healthy (W2, task 21).
 *
 * The database, the graph, and the heartbeat are fakes, so this runs offline.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { CLASSIFY_FAILSOFT_PREFIX } from "@/agent/fail-soft";

const RUN_ID = "11111111-1111-4111-8111-111111111111";
const auditEvents: Array<{ event: string; payload: unknown }> = [];
let graphState: Record<string, unknown> = {};

/** A chainable stand-in for drizzle's query builder that records inserts. */
function chain(): unknown {
  const result = Promise.resolve([{ id: RUN_ID }]);
  return new Proxy(result, {
    get(target, prop) {
      if (prop === "then" || prop === "catch" || prop === "finally") {
        const method = target[prop as "then"] as (...a: unknown[]) => unknown;
        return method.bind(target);
      }
      return (arg: unknown) => {
        if (prop === "values" && arg && typeof arg === "object" && "event" in arg) {
          const row = arg as { event: string; payload: unknown };
          auditEvents.push({ event: row.event, payload: row.payload });
        }
        return chain();
      };
    },
  });
}

vi.mock("@/db/client", () => ({
  getDb: () => ({ insert: () => chain(), update: () => chain(), select: () => chain() }),
}));
vi.mock("@/agent/graph", () => ({
  getCompiledTriageGraph: async () => ({
    invoke: async () => undefined,
    getState: async () => ({ values: graphState }),
  }),
}));
const ping = vi.fn(async () => undefined);
vi.mock("@/lib/heartbeat", () => ({ pingRunHeartbeat: () => ping() }));

const INPUT = {
  source: "flashlearnai",
  formType: "contact-form",
  payload: { message: "How do I reset my streak?" },
  priority: "normal" as const,
};

describe("startRun heartbeat and degraded runs", () => {
  beforeEach(() => {
    auditEvents.length = 0;
    ping.mockClear();
  });

  it("pings the heartbeat for a healthy run", async () => {
    graphState = {
      classification: { category: "support_question", confidence: 0.9, rationale: "How-to." },
      proposedAction: { type: "file_in_kb", payload: {}, reasoning: "Record it." },
    };
    const { startRun } = await import("@/lib/triage-runner");
    const result = await startRun(INPUT);

    expect(result.status).toBe("pending_approval");
    expect(result.degraded).toEqual([]);
    expect(ping).toHaveBeenCalledTimes(1);
    expect(auditEvents.map((e) => e.event)).not.toContain("degraded");
  });

  it("does not ping, and audits 'degraded', when classify failed soft", async () => {
    graphState = {
      classification: {
        category: "other",
        confidence: 0,
        rationale: `${CLASSIFY_FAILSOFT_PREFIX} withStructuredOutput is not a function`,
      },
      proposedAction: { type: "no_action", payload: {}, reasoning: "Nothing to do." },
    };
    const { startRun } = await import("@/lib/triage-runner");
    const result = await startRun(INPUT);

    expect(result.status).toBe("pending_approval");
    expect(result.degraded).toEqual(["classify"]);
    expect(ping).not.toHaveBeenCalled();
    expect(auditEvents).toContainEqual({ event: "degraded", payload: { nodes: ["classify"] } });
  });
});
