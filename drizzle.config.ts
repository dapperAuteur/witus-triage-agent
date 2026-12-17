import type { Config } from "drizzle-kit";
import { config as loadEnv } from "dotenv";

// `npm run db:migrate:prod` sets DRIZZLE_AMBIENT_ENV=1: the target then comes only from the
// shell or the CI job (.github/workflows/migrate-production.yml maps the NEON_DIRECT_URL secret
// onto STORAGE_DATABASE_URL_UNPOOLED), never from an env file, so a forgotten export fails
// instead of migrating whatever `.env.local` points at. See docs/01-operations.md.
const ambientOnly = process.env.DRIZZLE_AMBIENT_ENV === "1";

// drizzle-kit runs outside the Next.js runtime, so it only sees what `dotenv`
// loads for it. Load `.env.local` first (Next's machine-local convention),
// then `.env` as a fallback.
if (!ambientOnly) {
  loadEnv({ path: ".env.local", quiet: true });
  loadEnv({ quiet: true });
}

// Migrations run over the direct (unpooled) connection — DDL through a
// transaction pooler is unreliable. Fall back to the pooled URL if that is
// all that is configured (local runs only; the production script needs the direct one).
const migrationUrl = ambientOnly
  ? process.env.STORAGE_DATABASE_URL_UNPOOLED
  : (process.env.STORAGE_DATABASE_URL_UNPOOLED ?? process.env.STORAGE_DATABASE_URL);

if (!migrationUrl) {
  throw new Error(
    ambientOnly
      ? "db:migrate:prod reads STORAGE_DATABASE_URL_UNPOOLED from the environment only. " +
          "Export the Neon direct string first; see docs/01-operations.md, Production migrations."
      : "STORAGE_DATABASE_URL_UNPOOLED (preferred) or STORAGE_DATABASE_URL is " +
          "required to run drizzle-kit. See plans/user-tasks/01-provision-env-and-secrets.md.",
  );
}

export default {
  schema: "./db/schema.ts",
  out: "./db/migrations",
  dialect: "postgresql",
  dbCredentials: { url: migrationUrl },
} satisfies Config;
