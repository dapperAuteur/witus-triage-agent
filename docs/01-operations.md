# Operations runbook

The commands BAM runs for the deployed WitUS Triage Agent. Everything here runs from the repository
root on the laptop. Nothing here prints a secret, and this file never holds one: values come from the
dashboards named.

## Production migrations

### Automatic (the usual way)

`.github/workflows/migrate-production.yml` runs `npm run db:migrate:prod` (`drizzle-kit migrate`) on
every push to `main` that changes `db/migrations/**`, `drizzle.config.ts` or `package.json`, and on
demand. It reads one repository secret, `NEON_DIRECT_URL`, and passes it to drizzle-kit as
`STORAGE_DATABASE_URL_UNPOOLED`, the name `drizzle.config.ts` reads. Two runs never overlap
(`concurrency`), a missing secret fails the job with an `::error::` line naming it, and the job
summary lists the migration files and the rows in `drizzle.__drizzle_migrations`. A second run
applies nothing: drizzle-kit skips every migration the ledger already records.

**Run it by hand from GitHub:** Actions → **Migrate production database** → **Run workflow** →
branch `main` → **Run workflow**. Open the run; the summary is at the bottom of its page.

**Set the secret once** (no value is pasted or printed). The Neon project is the one the production
Vercel project is connected to (Vercel → witus-triage-agent → Storage). Its id, `gentle-band-62890040`, is the
repository variable `NEON_PROJECT_ID` that `neon-preview-cleanup.yml` already uses
(`gh variable get NEON_PROJECT_ID --repo dapperAuteur/witus-triage-agent`); if Vercel's Storage tab shows a
different project, use that one's id (Neon console, Project settings) and fix the variable too.
`main` is the project's default branch; if the CLI says there is no such branch,
`neon branches list --project-id gentle-band-62890040` names it. If `neon` says the stored session was rejected,
run `neon login` first.

```bash
neon connection-string main --project-id gentle-band-62890040 \
  | gh secret set NEON_DIRECT_URL --repo dapperAuteur/witus-triage-agent
```

`neon connection-string` prints the direct (unpooled) string unless `--pooled` is passed; the host
must have no `-pooler` in it. Add `--database-name <db> --role-name <role>` if the project has more
than one.

### Manual fallback (the day the workflow is broken)

From the repo, with the Neon CLI signed in. Nothing is written to a file:

```bash
cd /Users/bam/Code_NOiCloud/ai-builds/claude/lang-chain/witus-triage-agent
git checkout main && git pull --ff-only
export STORAGE_DATABASE_URL_UNPOOLED="$(neon connection-string main --project-id gentle-band-62890040)"
npm run db:migrate:prod
unset STORAGE_DATABASE_URL_UNPOOLED
```

`db:migrate:prod` reads no env file. `DRIZZLE_AMBIENT_ENV=1` makes `drizzle.config.ts` skip
`.env.local` and `.env`, and `DOTENV_CONFIG_PATH=/dev/null` stops drizzle-kit's own start-up load of
`.env`. So the export decides which database is migrated, and a forgotten export stops with
"db:migrate:prod reads STORAGE_DATABASE_URL_UNPOOLED from the environment only" instead of migrating
the laptop database. (`npm run db:migrate`, the local command, still reads `.env.local`.)

**Expected output:** `Reading config file '.../drizzle.config.ts'`, `Using 'pg' driver for database
querying`, then `[✓] migrations applied successfully!`, exit 0. When the database is already current
it applies nothing and prints the same lines.

### Check by query (read-only)

```bash
psql "$(neon connection-string main --project-id gentle-band-62890040)" -X -A -t \
  -c "select id, created_at from drizzle.__drizzle_migrations order by id"
```

Expect one row per file in `db/migrations/` (four as of 2026-12-16: `0000` to `0003`). If the table is
missing, or has fewer rows than the tables in `public` suggest, the database was built some other way
(for example `db:push`): stop and baseline it before the workflow runs, or `0000` will collide with
the existing tables.

### Not part of this workflow

- **LangGraph checkpoint tables** (`checkpoints`, `checkpoint_writes`, `checkpoint_blobs`, ...): the
  library creates them with `setup()` on the app's first graph call (`agent/checkpointer.ts`), over
  the same `STORAGE_DATABASE_URL_UNPOOLED`. No migration file owns them.
- **`npm run db:seed`** loads the hand-labeled fixture submissions into a local database for
  development. It is never run against production.
