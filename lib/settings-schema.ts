import { z } from "zod";
import { TRIAGE_PROVIDERS } from "@/agent/model-config";

/**
 * Validation for the /admin settings form body (PUT /api/admin/settings).
 *
 * It lives outside the route file so tests can import it without Next's
 * request plumbing (a route module may only export its handlers and config).
 * Both the provider enum and the per-provider models object are built from
 * `TRIAGE_PROVIDERS`, so adding or removing a provider in one place propagates
 * here: a removed provider (Cerebras, 2026-12-15) is refused as `provider`,
 * and a stale `models.cerebras` block is dropped, since `z.object` strips
 * unknown keys.
 */
const nodeModelsSchema = z.object({
  classify: z.string().trim().min(1),
  propose: z.string().trim().min(1),
  draft_reply: z.string().trim().min(1),
});

export const modelsSchema = z.object(
  Object.fromEntries(
    TRIAGE_PROVIDERS.map((p) => [p, nodeModelsSchema]),
  ) as Record<(typeof TRIAGE_PROVIDERS)[number], typeof nodeModelsSchema>,
);

export const settingsSchema = z.object({
  provider: z.enum(TRIAGE_PROVIDERS),
  models: modelsSchema,
  temperature: z.number().min(0).max(2),
  maxTokens: z.number().int().min(64).max(8192),
  tracingEnabled: z.boolean(),
});

export type SettingsInput = z.infer<typeof settingsSchema>;
