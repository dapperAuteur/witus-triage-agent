/**
 * Offline-by-default guard (see __tests__/setup.ts).
 *
 * Without TRIAGE_LIVE_TESTS=1 the suite must not see a real credential, reach
 * the network, or open a database connection. The console lines print only
 * true/false, never a value, so the run log can be pasted anywhere.
 */
import { describe, it, expect } from "vitest";
import pg from "pg";
import { LIVE_TESTS } from "./setup";

const CHECKED = [
  "STORAGE_DATABASE_URL",
  "ANTHROPIC_API_KEY",
  "GEMINI_API_KEY",
  "MOBILE_TEXT_ALERTS_API_KEY",
  "MOBILE_TEXT_ALERTS_RECIPIENTS",
  "LANGSMITH_API_KEY",
] as const;

describe.skipIf(LIVE_TESTS)("offline test guard", () => {
  it("clears credential variables", () => {
    for (const name of CHECKED) {
      const empty = !process.env[name];
      console.log(`[offline-guard] ${name} empty: ${empty}`);
      expect(empty).toBe(true);
    }
  });

  it("blocks fetch", async () => {
    await expect(fetch("https://api.anthropic.com/v1/messages")).rejects.toThrow(
      /blocked in offline tests/,
    );
  });

  it("blocks pg connections", async () => {
    const client = new pg.Client({ connectionString: "postgres://u:p@127.0.0.1:1/x" });
    await expect(client.connect()).rejects.toThrow(/blocked in offline tests/);
    const pool = new pg.Pool({ connectionString: "postgres://u:p@127.0.0.1:1/x" });
    await expect(pool.query("select 1")).rejects.toThrow(/blocked in offline tests/);
    await pool.end();
  });
});
