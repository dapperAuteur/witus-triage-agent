/**
 * The /admin settings validator (`lib/settings-schema.ts`). Pins that a
 * removed provider is refused as the provider and that a stale models block
 * for it is dropped rather than failing the save.
 */
import { describe, expect, it } from "vitest";
import { DEFAULT_MODELS, TRIAGE_PROVIDERS } from "@/agent/model-config";
import { settingsSchema } from "@/lib/settings-schema";

function validBody(provider: string = "google") {
  const models: Record<string, Record<string, string>> = Object.fromEntries(
    TRIAGE_PROVIDERS.map((p) => [p, { ...DEFAULT_MODELS[p] }]),
  );
  return { provider, models, temperature: 0, maxTokens: 1024, tracingEnabled: false };
}

describe("settingsSchema", () => {
  it("accepts every provider in TRIAGE_PROVIDERS", () => {
    for (const provider of TRIAGE_PROVIDERS) {
      expect(settingsSchema.safeParse(validBody(provider)).success).toBe(true);
    }
  });

  it("refuses cerebras as the provider", () => {
    const parsed = settingsSchema.safeParse(validBody("cerebras"));
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(parsed.error.issues.map((i) => i.path.join("."))).toContain(
        "provider",
      );
    }
  });

  it("drops a stale cerebras models block instead of failing the save", () => {
    const body = validBody("google");
    body.models.cerebras = {
      classify: "gpt-oss-120b",
      propose: "gpt-oss-120b",
      draft_reply: "gpt-oss-120b",
    };
    const parsed = settingsSchema.safeParse(body);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect("cerebras" in parsed.data.models).toBe(false);
      expect(parsed.data.provider).toBe("google");
    }
  });

  it("requires a models block for every provider", () => {
    const body = validBody("google");
    delete body.models.together;
    expect(settingsSchema.safeParse(body).success).toBe(false);
  });
});
