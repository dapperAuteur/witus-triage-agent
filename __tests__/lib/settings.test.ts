/**
 * `lib/settings.ts`: how a stored `app_settings` row becomes the runtime
 * settings, with no database. Cerebras was removed on 2026-12-15 (task 25);
 * the production row still said `cerebras` at that moment, so the code must
 * take that row without crashing, fall back to the default provider, and say
 * so in the log.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppSettingsRow } from "@/db/schema";
import {
  DEFAULT_MODELS,
  GOOGLE_MODEL,
  TRIAGE_NODES,
} from "@/agent/model-config";

// No database in these tests: a reachable `getDb` would need a connection
// string, and `readRow` must treat a throwing client as "no row".
vi.mock("@/db/client", () => ({
  getDb: () => {
    throw new Error("no database in this test");
  },
}));

const baseEnv = { ...process.env };

function row(overrides: Partial<AppSettingsRow>): AppSettingsRow {
  return {
    id: "singleton",
    provider: "mistral",
    models: {},
    temperature: 0.2,
    maxTokens: 512,
    tracingEnabled: false,
    updatedAt: new Date("2026-05-25T00:00:00Z"),
    ...overrides,
  };
}

beforeEach(() => {
  vi.resetModules();
});

afterEach(() => {
  process.env = { ...baseEnv };
  vi.restoreAllMocks();
});

describe("resolveSettings", () => {
  it("defaults to google and gemini-2.5-flash when there is no row", async () => {
    const { resolveSettings } = await import("@/lib/settings");
    const settings = resolveSettings(null);
    expect(settings.provider).toBe("google");
    for (const node of TRIAGE_NODES) {
      expect(settings.models.google[node]).toBe(GOOGLE_MODEL);
    }
  });

  it("keeps a stored provider this build knows, without a warning", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { resolveSettings } = await import("@/lib/settings");
    const settings = resolveSettings(
      row({
        provider: "mistral",
        models: { mistral: { classify: "mistral-large-latest" } },
      }),
    );
    expect(settings.provider).toBe("mistral");
    expect(settings.models.mistral.classify).toBe("mistral-large-latest");
    expect(settings.models.mistral.propose).toBe(DEFAULT_MODELS.mistral.propose);
    expect(warn).not.toHaveBeenCalled();
  });

  it("falls back to google for a stored cerebras row and warns once, naming it", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { resolveSettings } = await import("@/lib/settings");
    const settings = resolveSettings(
      row({
        provider: "cerebras",
        models: {
          cerebras: {
            classify: "gpt-oss-120b",
            propose: "gpt-oss-120b",
            draft_reply: "gpt-oss-120b",
          },
        },
      }),
    );
    expect(settings.provider).toBe("google");
    expect("cerebras" in settings.models).toBe(false);
    // The rest of the row still applies.
    expect(settings.temperature).toBe(0.2);
    expect(settings.maxTokens).toBe(512);
    expect(warn).toHaveBeenCalledTimes(1);
    const line = String(warn.mock.calls[0][0]);
    expect(line).toContain("cerebras");
    expect(line).toContain("google");
  });
});

describe("providerOverride", () => {
  it("ignores cerebras in TRIAGE_LLM_PROVIDER", async () => {
    process.env.TRIAGE_LLM_PROVIDER = "cerebras";
    const { providerOverride } = await import("@/lib/settings");
    expect(providerOverride()).toBeNull();
  });

  it("accepts a known provider in any case", async () => {
    process.env.TRIAGE_LLM_PROVIDER = "Mistral";
    const { providerOverride } = await import("@/lib/settings");
    expect(providerOverride()).toBe("mistral");
  });
});

describe("getSettings", () => {
  it("uses the defaults when the database is unreachable", async () => {
    const { getSettings } = await import("@/lib/settings");
    const settings = await getSettings();
    expect(settings.provider).toBe("google");
    expect(settings.models.google.classify).toBe(GOOGLE_MODEL);
  });
});
