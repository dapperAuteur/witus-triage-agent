/**
 * Guards the built-in Cerebras model ids against ids the provider has retired.
 *
 * Bug 8 part 2: the default `llama-3.3-70b` stopped being served (Cerebras
 * deprecated it on 2026-02-16 and names `gpt-oss-120b` as the replacement), so
 * every Cerebras call answered 404. The lists below are copied from the
 * provider's own pages, read 2026-12-14:
 *   - retired ids: https://inference-docs.cerebras.ai/support/deprecation
 *   - served ids:  https://api.cerebras.ai/public/v1/models (no key needed)
 * When Cerebras retires another model, add it to RETIRED and update the default.
 */
import { describe, expect, it } from "vitest";
import { CEREBRAS_MODEL, DEFAULT_MODELS, TRIAGE_NODES } from "@/agent/model-config";

const CEREBRAS_RETIRED = [
  "gemma-4-31b",
  "zai-glm-4.7",
  "llama3.1-8b",
  "qwen-3-235b-a22b-instruct-2507",
  "zai-glm-4.6",
  "llama-3.3-70b",
  "qwen-3-32b",
  "qwen-3-235b-a22b-thinking-2507",
  "qwen-3-coder-480b",
  "llama-4-scout-17b-16e-instruct",
  "llama-4-maverick-17b-128e-instruct",
  "deepseek-r1-distill-llama-70b",
  "qwen-3-235b-a22b",
  "llama3.1-70b",
];

const CEREBRAS_SERVED = ["gpt-oss-120b", "qwen-3.8-27b", "inkling-2-small"];

describe("Cerebras default model", () => {
  it("is not an id Cerebras has retired", () => {
    expect(CEREBRAS_RETIRED).not.toContain(CEREBRAS_MODEL);
  });

  it("is an id the provider's public model list serves", () => {
    expect(CEREBRAS_SERVED).toContain(CEREBRAS_MODEL);
  });

  it("is the id every node uses when app_settings leaves a slot blank", () => {
    for (const node of TRIAGE_NODES) {
      expect(DEFAULT_MODELS.cerebras[node]).toBe(CEREBRAS_MODEL);
    }
  });
});
