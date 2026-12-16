/**
 * Guards the provider table in `agent/model-config.ts`.
 *
 * Cerebras was removed on 2026-12-15 (task 25): it retired the model the agent
 * used and no longer has an ongoing free tier. The default provider is Google
 * Gemini. These tests pin both, so a later edit cannot bring the provider back
 * by accident or move the default without a test saying so.
 */
import { describe, expect, it } from "vitest";
import {
  DEFAULT_MODELS,
  DEFAULT_PROVIDER,
  GOOGLE_MODEL,
  PROVIDER_COST_CLASS,
  PROVIDER_LABELS,
  TRIAGE_NODES,
  TRIAGE_PROVIDERS,
} from "@/agent/model-config";

describe("provider table", () => {
  it("no longer lists cerebras anywhere", () => {
    expect(TRIAGE_PROVIDERS).not.toContain("cerebras");
    expect(Object.keys(DEFAULT_MODELS)).not.toContain("cerebras");
    expect(Object.keys(PROVIDER_LABELS)).not.toContain("cerebras");
    expect(Object.keys(PROVIDER_COST_CLASS)).not.toContain("cerebras");
  });

  it("lists the six providers in display order, free first", () => {
    expect(TRIAGE_PROVIDERS).toEqual([
      "ollama",
      "openrouter",
      "mistral",
      "together",
      "anthropic",
      "google",
    ]);
  });

  it("gives every provider a label, a cost class and a model for every node", () => {
    for (const provider of TRIAGE_PROVIDERS) {
      expect(PROVIDER_LABELS[provider]).toBeTruthy();
      expect(["free", "paid"]).toContain(PROVIDER_COST_CLASS[provider]);
      for (const node of TRIAGE_NODES) {
        expect(DEFAULT_MODELS[provider][node]).toBeTruthy();
      }
    }
  });
});

describe("default provider", () => {
  it("is google", () => {
    expect(DEFAULT_PROVIDER).toBe("google");
    expect(TRIAGE_PROVIDERS).toContain(DEFAULT_PROVIDER);
  });

  it("uses gemini-2.5-flash for every node when app_settings leaves a slot blank", () => {
    expect(GOOGLE_MODEL).toBe("gemini-2.5-flash");
    for (const node of TRIAGE_NODES) {
      expect(DEFAULT_MODELS[DEFAULT_PROVIDER][node]).toBe(GOOGLE_MODEL);
    }
  });
});
