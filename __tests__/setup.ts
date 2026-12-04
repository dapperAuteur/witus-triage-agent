// Vitest setup. The suite is OFFLINE BY DEFAULT.
//
// Without an explicit opt-in, this file:
//   * does NOT load `.env.local` / `.env`;
//   * deletes every credential-shaped variable the shell may have exported
//     (provider keys, database URLs, Mobile Text Alerts, LangSmith, OIDC,
//     Sentry, Honeycomb, Better Stack, ingest secrets), so no test can read a
//     real key by accident;
//   * replaces `fetch` with a function that throws, and makes `pg` refuse to
//     connect, so no test can reach a model, a database, or the SMS provider.
//     A test that needs `fetch` stubs it itself (`vi.stubGlobal("fetch", ...)`).
//
// Live tests (real LLM, real Postgres) run only with `TRIAGE_LIVE_TESTS=1`,
// which restores the old behavior: load `.env.local`, leave the network alone.
// Example: `TRIAGE_LIVE_TESTS=1 npx vitest run __tests__/agent/classify.test.ts`.
//
// Same contract as the Python port's `tests/conftest.py`.
import { config as loadEnv } from "dotenv";
import pg from "pg";

export const LIVE_TESTS = process.env.TRIAGE_LIVE_TESTS === "1";

/** Variables cleared in offline mode, by name. */
const OFFLINE_CLEARED = [
  "STORAGE_DATABASE_URL",
  "STORAGE_DATABASE_URL_UNPOOLED",
  "DATABASE_URL",
  "ANTHROPIC_API_KEY",
  "GEMINI_API_KEY",
  "CEREBRAS_API_KEY",
  "OPENROUTER_API_KEY",
  "MISTRAL_API_KEY",
  "TOGETHER_API_KEY",
  "OLLAMA_BASE_URL",
  "TRIAGE_LLM_PROVIDER",
  "TRIAGE_FALLBACK_PROVIDERS",
  "MOBILE_TEXT_ALERTS_API_KEY",
  "MOBILE_TEXT_ALERTS_RECIPIENTS",
  "BETTERSTACK_HEARTBEAT_URL",
  "SENTRY_DSN",
  "NEXT_PUBLIC_SENTRY_DSN",
  "INBOX_INGEST_URL",
  "OUTBOX_INGEST_URL",
  "VERCEL_ENV",
  "RUN_EVAL",
];

/** Anything credential-shaped is cleared too, whatever its exact name. */
const CREDENTIAL_SHAPED =
  /(API_KEY|_SECRET|SECRET_|_TOKEN|DATABASE_URL|PASSWORD|_DSN$|^LANGSMITH_|^LANGCHAIN_)/;

export class OfflineTestError extends Error {
  constructor(what: string) {
    super(
      `${what} is blocked in offline tests. Stub it in the test, or run live ` +
        `tests with TRIAGE_LIVE_TESTS=1 (see __tests__/setup.ts).`,
    );
    this.name = "OfflineTestError";
  }
}

if (LIVE_TESTS) {
  loadEnv({ path: ".env.local", quiet: true });
  loadEnv({ quiet: true });
} else {
  for (const name of Object.keys(process.env)) {
    if (OFFLINE_CLEARED.includes(name) || CREDENTIAL_SHAPED.test(name)) {
      delete process.env[name];
    }
  }
  // Tracing stays off: LangSmith would otherwise try to post run trees.
  process.env.LANGSMITH_TRACING = "false";
  process.env.LANGCHAIN_TRACING_V2 = "false";

  globalThis.fetch = (async (input: unknown) => {
    // Name the host only, never the full URL (it may carry a token).
    let host = "request";
    try {
      host = new URL(input instanceof Request ? input.url : String(input)).host;
    } catch {
      // not a URL; keep the generic name
    }
    throw new OfflineTestError(`fetch to ${host}`);
  }) as typeof fetch;

  // `Pool#connect` calls `Client#connect(callback)`; support both forms.
  pg.Client.prototype.connect = function blockedConnect(
    callback?: (err: Error) => void,
  ) {
    const err = new OfflineTestError("pg.Client#connect");
    if (typeof callback === "function") {
      process.nextTick(() => callback(err));
      return undefined as never;
    }
    return Promise.reject(err);
  } as typeof pg.Client.prototype.connect;
}
