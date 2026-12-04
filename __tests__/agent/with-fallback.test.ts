/**
 * Provider fallback keeps structured output (guardrail gap W2, task 21).
 *
 * Two fake models stand in for two providers: the primary returns text that
 * is not JSON (so its structured parse throws, like a rate limit or a bad
 * answer would), and the fallback returns a valid classification. Offline: the
 * real `buildChatModel` is mocked, so no key, database, or network is touched.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { FakeListChatModel } from "@langchain/core/utils/testing";
import { ClassificationSchema, type RawSubmission } from "@/agent/schemas";
import type { TriageState } from "@/agent/state";

const VALID = {
  category: "billing_issue",
  confidence: 0.9,
  rationale: "The sender was charged twice.",
};

const models: Record<string, FakeListChatModel> = {};

vi.mock("@/agent/model", () => ({
  buildChatModel: vi.fn(async (opts: { provider?: string }) => {
    const model = models[opts.provider ?? "primary"];
    if (!model) throw new Error(`no fake for ${opts.provider}`);
    return model;
  }),
}));

function fake(response: string): FakeListChatModel {
  return new FakeListChatModel({ responses: [response] });
}

function makeState(): TriageState {
  const rawSubmission: RawSubmission = {
    submissionId: "fallback-test",
    productSlug: "flashlearnai",
    formType: "contact-form",
    submittedAt: new Date().toISOString(),
    body: "I was charged twice this month.",
    priority: "normal",
  };
  return {
    rawSubmission,
    classification: undefined,
    enrichment: undefined,
    proposedAction: undefined,
    approval: undefined,
    execution: undefined,
  };
}

describe("buildStructuredModelWithFallback", () => {
  beforeEach(() => {
    vi.resetModules();
    for (const key of Object.keys(models)) delete models[key];
  });
  afterEach(() => {
    delete process.env.TRIAGE_FALLBACK_PROVIDERS;
  });

  it("documents the old bug: a withFallbacks() chain has no withStructuredOutput", () => {
    const chained = fake("{}").withFallbacks([fake("{}")]);
    expect("withStructuredOutput" in chained).toBe(false);
  });

  it("returns the fallback's parsed output when the primary fails", async () => {
    process.env.TRIAGE_FALLBACK_PROVIDERS = "anthropic";
    models.primary = fake("this is not JSON");
    models.anthropic = fake(JSON.stringify(VALID));
    const primarySpy = vi.spyOn(models.primary, "invoke");
    const fallbackSpy = vi.spyOn(models.anthropic, "invoke");

    const { buildStructuredModelWithFallback } = await import("@/agent/with-fallback");
    const model = await buildStructuredModelWithFallback(
      { node: "classify" },
      ClassificationSchema,
      { name: "classify_submission" },
    );
    const out = await model.invoke([["human", "hi"]]);

    expect(out).toEqual(VALID);
    expect(primarySpy).toHaveBeenCalledTimes(1);
    expect(fallbackSpy).toHaveBeenCalledTimes(1);
  });

  it("does not call the fallback when the primary succeeds", async () => {
    process.env.TRIAGE_FALLBACK_PROVIDERS = "anthropic";
    models.primary = fake(JSON.stringify(VALID));
    models.anthropic = fake(JSON.stringify({ ...VALID, category: "spam" }));
    const fallbackSpy = vi.spyOn(models.anthropic, "invoke");

    const { buildStructuredModelWithFallback } = await import("@/agent/with-fallback");
    const model = await buildStructuredModelWithFallback(
      { node: "classify" },
      ClassificationSchema,
      { name: "classify_submission" },
    );

    expect(await model.invoke([["human", "hi"]])).toEqual(VALID);
    expect(fallbackSpy).not.toHaveBeenCalled();
  });

  it("works with no chain configured", async () => {
    models.primary = fake(JSON.stringify(VALID));
    const { buildStructuredModelWithFallback } = await import("@/agent/with-fallback");
    const model = await buildStructuredModelWithFallback(
      { node: "classify" },
      ClassificationSchema,
      { name: "classify_submission" },
    );
    expect(await model.invoke([["human", "hi"]])).toEqual(VALID);
  });

  it("classify gets a real classification (not fail-soft) through the chain", async () => {
    process.env.TRIAGE_FALLBACK_PROVIDERS = "anthropic";
    models.primary = fake("rate limited");
    models.anthropic = fake(JSON.stringify(VALID));

    const { classify } = await import("@/agent/nodes/classify");
    const { failedSoftNodes } = await import("@/agent/fail-soft");
    const update = await classify(makeState());

    expect(update.classification).toEqual(VALID);
    expect(failedSoftNodes({ classification: update.classification })).toEqual([]);
  });
});
