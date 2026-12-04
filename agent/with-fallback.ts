/**
 * Build a structured-output model for a node, with a provider-fallback chain.
 *
 * When `TRIAGE_FALLBACK_PROVIDERS` is set (comma-separated provider names,
 * e.g. `openrouter,anthropic`), the primary model (chosen from the dashboard
 * settings) gets a fallback chain: if it throws (rate limit, 5xx, quota
 * exhaustion, unparseable output), each fallback is tried in order. Anthropic /
 * Google appear here as the paid emergency tier that catches a free-tier wall
 * during a demo click.
 *
 * ORDER MATTERS. In LangChain JS, `model.withFallbacks([...])` returns a
 * `RunnableWithFallbacks`, which has no `withStructuredOutput` method. The old
 * code built the chain first and called `withStructuredOutput` on the result,
 * so with the env var set every classify / propose / draft call threw and
 * failed soft (guardrail gap W2, task 21). The chain is now built AFTER
 * structured output: `withStructuredOutput` is applied to the primary and to
 * every fallback, and the structured runnables are chained. (The Python port
 * gets this for free: `RunnableWithFallbacks` there forwards
 * `with_structured_output`.)
 *
 * The accuracy eval intentionally calls `buildChatModel` directly (no
 * fallback) so a single run pins to one provider and the EVAL.md row records
 * exactly which model produced the score.
 */
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import type { BaseLanguageModelInput } from "@langchain/core/language_models/base";
import type { Runnable } from "@langchain/core/runnables";
import type { InteropZodType } from "@langchain/core/utils/types";
import { getEnv } from "@/lib/env";
import {
  buildChatModel,
  type BuildChatModelOptions,
} from "./model";
import { type TriageLlmProvider } from "./model-config";

const VALID_PROVIDERS: ReadonlySet<TriageLlmProvider> = new Set([
  "anthropic",
  "google",
  "ollama",
  "cerebras",
  "openrouter",
  "mistral",
  "together",
]);

/**
 * Parse `TRIAGE_FALLBACK_PROVIDERS` into a list of provider names. Unknown
 * entries are dropped (with a console.warn) so a stale env value never
 * prevents the primary call from running.
 */
export function parseFallbackProviders(
  raw: string | undefined,
): TriageLlmProvider[] {
  if (!raw) return [];
  return raw
    .split(",")
    .map((p) => p.trim().toLowerCase())
    .filter((p): p is TriageLlmProvider => {
      if (!p) return false;
      if (!VALID_PROVIDERS.has(p as TriageLlmProvider)) {
        console.warn(
          `[triage] TRIAGE_FALLBACK_PROVIDERS: dropping unknown provider "${p}"`,
        );
        return false;
      }
      return true;
    });
}

/** The structured-output options every caller passes (`name` = tool name). */
export interface StructuredOutputOptions {
  name: string;
}

/**
 * Build the structured-output runnable for `opts.node`. With no fallback
 * chain configured this is `primary.withStructuredOutput(schema, options)`.
 * With a chain, each provider's model gets `withStructuredOutput` first and the
 * results are chained, so the output stays parsed whichever provider answers.
 */
export async function buildStructuredModelWithFallback<
  RunOutput extends Record<string, unknown>,
>(
  opts: BuildChatModelOptions,
  schema: InteropZodType<RunOutput>,
  options: StructuredOutputOptions,
): Promise<Runnable<BaseLanguageModelInput, RunOutput>> {
  const structured = (model: BaseChatModel) =>
    model.withStructuredOutput<RunOutput>(schema, options);

  const primary = structured(await buildChatModel(opts));
  const chain = parseFallbackProviders(getEnv().TRIAGE_FALLBACK_PROVIDERS);
  if (chain.length === 0) return primary;

  const fallbacks = await Promise.all(
    chain.map(async (provider) =>
      structured(await buildChatModel({ ...opts, provider })),
    ),
  );
  return primary.withFallbacks(fallbacks);
}
