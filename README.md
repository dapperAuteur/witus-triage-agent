# WitUS Triage Agent

A LangGraph agent that reads incoming **WitUS Inbox** submissions, classifies them,
enriches them with context, proposes an action, and **waits for a human to approve**
before doing anything irreversible.

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-20%2B-brightgreen.svg)](https://nodejs.org)
[![TypeScript](https://img.shields.io/badge/typescript-strict-blue.svg)](https://www.typescriptlang.org)
[![Observability](https://img.shields.io/badge/observability-LangSmith-7c3aed.svg)](https://smith.langchain.com)

```
classify → enrich → propose → human approval → execute | log rejection
```

---

## TL;DR

WitUS Inbox collects form submissions from across a small ecosystem of products into one
table. Reading every webhook by hand does not scale. This repo is the LangGraph agent
that triages that traffic: typed graph state, schema-validated tools, and a
human-in-the-loop interrupt that **pauses the graph** until an operator approves. It is
production code with a real database, real auth, and real failure handling, not a demo.

It also runs on **six LLM providers from one codebase**: Google Gemini 2.5 Flash is the
default, with Anthropic Claude Sonnet 4.6, Mistral, OpenRouter, Together AI and a local
Ollama a dashboard setting away. The admin dashboard at `/admin` picks the provider and
the model **per graph node**, so the same agent can be tested cheaply and tuned without
a redeploy.

A 4-lesson curriculum under [`docs/lessons/`](docs/lessons/README.md) teaches the
patterns this repo demonstrates.

---

## The problem

WitUS Inbox is a small internal tool that ingests signed webhooks from every product in
the WitUS ecosystem (CentenarianOS, FlashLearnAI, Wanderlearn, Fly.WitUS, Work.WitUS,
Tour Manager OS, witus.online) and lands them in one canonical `submission` table.

Without an agent, every submission, the obvious ones included, costs human attention.
Most are resolvable in two clicks; a few are urgent; the rest are pattern-matchable
noise. This agent sits between the webhook and the human. It does the read-and-propose.
The human keeps the decision.

---

## Architecture

```mermaid
graph TD
    START([Webhook received]) --> CLASSIFY[Classify submission]
    CLASSIFY --> ENRICH[Enrich with past context]
    ENRICH --> PROPOSE[Propose action]
    PROPOSE --> APPROVAL{Human approval}
    APPROVAL -->|approved / edited| EXECUTE[Execute action]
    APPROVAL -->|rejected| LOG[Log + close]
    EXECUTE --> END([Done])
    LOG --> END
```

Six nodes. One durable approval interrupt. Five tools. One typed `TriageState` object
that carries everything between steps. The graph is one small, readable file:
[`agent/graph.ts`](agent/graph.ts).

---

## The three patterns

This repo demonstrates three LangGraph patterns; each has a companion lesson.

### 1. Typed graph state

Every node reads and writes one `TriageState` object, the contract between nodes. Each
field is owned by exactly one producing node and is optional until that node runs.

```ts
export const TriageStateAnnotation = Annotation.Root({
  rawSubmission: Annotation<RawSubmission>,
  classification: Annotation<Classification | undefined>,
  enrichment: Annotation<Enrichment | undefined>,
  proposedAction: Annotation<ProposedAction | undefined>,
  approval: Annotation<Approval | undefined>,
  execution: Annotation<Execution | undefined>,
});
```

Full state: [`agent/state.ts`](agent/state.ts) · Schemas: [`agent/schemas.ts`](agent/schemas.ts)

### 2. Schema-validated tools

Each of the five tools is a `tool()` wrapper with a Zod input schema: the same schema
documents the inputs, validates them, and (when bound to a model) becomes the JSON schema
the model sees.

```ts
export const searchPastSubmissions = tool(runSearchPastSubmissions, {
  name: "search_past_submissions",
  description: "Find prior WitUS Inbox submissions from the same contact email.",
  schema: SearchPastSubmissionsInputSchema,
});
```

All five tools: [`agent/tools/`](agent/tools/)

### 3. Human-in-the-loop interrupt

The graph pauses at `human_approval` via a real LangGraph `interrupt()`. A Postgres
checkpointer persists the paused run, so the pause survives across HTTP requests and
process restarts. The approval arrives on a *separate* request and resumes the exact
same graph thread with `new Command({ resume })`. Execution is unreachable except through
an approval. This is the pattern most agent demos skip and production systems need.

Nodes: [`agent/nodes/`](agent/nodes/) · Checkpointer: [`agent/checkpointer.ts`](agent/checkpointer.ts)

---

## Quick start

You need **Node 20+** and a **Postgres 16** database (local, or Neon's free tier). This
repo owns its own database. It does not connect to the live WitUS Inbox DB.

```bash
# 1. Install
npm install

# 2. Create a database
createdb witus_triage_agent

# 3. Configure
cp .env.example .env.local
#    Minimum to run the graph:
#      STORAGE_DATABASE_URL=postgresql://localhost:5432/witus_triage_agent
#      STORAGE_DATABASE_URL_UNPOOLED=postgresql://localhost:5432/witus_triage_agent
#      GEMINI_API_KEY=...        (testing — or ANTHROPIC_API_KEY for production)

# 4. Create the tables
npm run db:migrate

# 5. Seed the 25 hand-labeled fixture submissions
npm run db:seed

# 6. Run
npm run dev          # http://localhost:3000
```

`npm test` runs offline: it never loads `.env.local`, clears credential variables, and blocks
`fetch` and Postgres connections, so it cannot spend a model call, touch a database, or send a
text. `npm run test:live` (`TRIAGE_LIVE_TESTS=1`) loads `.env.local` and runs the live-LLM and DB
tests too.
The PRD's target is clone-to-running in under 15 minutes. If it is slower for you, that
is a real bug worth an issue.

---

## For operators (no code required)

If you just need to *use* the dashboard (review the queue, approve or reject), start with
the **operator guide**, written in plain language with no setup steps:

- In the running app: **[`/help`](http://localhost:3000/help)** (linked from the menu and
  footer; reachable without signing in).
- As markdown: **[`docs/operator-guide/`](docs/operator-guide/README.md)**: getting
  started, the queue, reading a run, approving/rejecting, what the categories mean, and an
  FAQ.

The menu and ecosystem footer appear on every page; the menu is auth-aware (a minimal
header signed out, the full dashboard nav plus **Sign out** once you sign in) and collapses
to a hamburger on small screens.

### Ecosystem SSO ("Sign in with WitUS")

Entirely optional, and completely dark unless `WITUS_OIDC_CLIENT_ID` is set. The button, the
provider and the silent probe all follow that one variable (since 2026-12-17; the public flag
`NEXT_PUBLIC_WITUS_SSO` is no longer read). When it is configured:

- **"Continue as ..."** — the sign-in page renders immediately as it always did, and asks
  the WitUS IdP in parallel whether this browser already has an ecosystem session. If it
  answers, the WitUS button's label becomes `Continue as <name>`. A blocked, failed, or
  timed-out check is **completely invisible**: no error, no spinner, no layout shift. That
  is the common case on Safari and Firefox, which partition the third-party cookie the
  check depends on. The name is display copy only — it never authenticates anyone, and the
  `ADMIN_EMAIL` gate in `lib/auth.ts` still decides who gets in.
- **Sign out, or sign out of WitUS everywhere** (BAM, 2026-10-29, witus task 128 option
  (b)) — **Sign out** ends only this app's session and goes to `/`; the WitUS session and
  every other WitUS app stay signed in. A second, secondary menu item, **Sign out of WitUS
  everywhere**, also ends the shared WitUS session; its help text says other WitUS apps
  stay signed in until you sign out of them. It destroys the local NextAuth session
  *first*, so an unreachable IdP can never leave you signed in here, and it only appears
  when this app is a configured ecosystem OIDC client.

See `lib/silent-sso.ts` for the full design and its reasoning.

---

## Tech stack

| Layer | Choice |
|---|---|
| Runtime | Node.js 20+, Next.js 16 (app router, root layout) |
| Language | TypeScript strict |
| Agent | `@langchain/langgraph` 1.x + `@langchain/langgraph-checkpoint-postgres` |
| LLM | `@langchain/google-genai` (Gemini 2.5 Flash, testing) · `@langchain/anthropic` (Claude Sonnet 4.6, production) |
| Database | Postgres / Neon, via Drizzle ORM on `node-postgres` |
| Auth | NextAuth v4 (magic-link, single-operator) · optional "Sign in with WitUS" ecosystem OIDC · deny + waitlist for non-operators |
| Observability | LangSmith (optional, fail-soft) · Honeycomb via OpenTelemetry / `@vercel/otel` (optional, inert without a key) |
| Error monitoring | Better Stack via the `@sentry/nextjs` SDK (optional, inert without a DSN) · Better Stack run heartbeat (optional, inert without a URL) |
| UI | Tailwind v4, hand-rolled components in the WitUS Inbox identity |
| Testing | Vitest |

The LLM provider is the one saved at `/admin` (Google Gemini when nothing is saved), or
forced with `TRIAGE_LLM_PROVIDER`.

---

## Curriculum

A 4-lesson, code-along walkthrough (every snippet links to the file it came from):

1. [From a chain to a graph](docs/lessons/01-chain-to-graph.md)
2. [Designing agent state](docs/lessons/02-agent-state.md)
3. [Tools and the human-in-the-loop interrupt](docs/lessons/03-tools-and-approval.md)
4. [Observability: reading a trace](docs/lessons/04-observability.md)

---

## Project structure

```
agent/
  graph.ts          The LangGraph state machine (the whole graph, one file)
  state.ts          TriageState — the typed object that flows through it
  schemas.ts        Zod schemas; every payload type is z.infer of one
  checkpointer.ts   PostgresSaver — makes the interrupt durable
  model.ts          Six-provider chat-model factory
  nodes/            classify · enrich · propose · humanApproval · execute · logRejection
  tools/            5 tools, each a tool() wrapper with a Zod schema
app/
  layout.tsx        root layout — shared menu + ecosystem footer on every page
  help/             public operator help (in-app onboarding guide)
  api/triage/       start (HMAC webhook) · runs · runs/[id] · approve · reject
  api/health/       uptime probe · `select 1` against Postgres · never cached
  api/admin/        settings — per-node model configuration
  triage/           operator dashboard — queue, run detail, history, waitlist
  admin/            per-node LLM model picker
db/
  schema.ts         Drizzle schema — submission mirror, triage, app_settings,
                    waitlist, auth tables
  migrations/
lib/                env · auth · session · hmac · sms · langsmith · triage-runner ·
                    settings · waitlist · inbox-sender · inbox-contract ·
                    submit-to-inbox · sentry-scrub
instrumentation.ts  Next runtime hook: error-monitoring init + onRequestError
sentry.*.config.ts  Server / edge error-monitoring init (inert without a DSN)
docs/
  01-operations.md  Runbook: production migrations (automatic and by hand)
  STYLEGUIDE.md     Code + style guide
  operator-guide/   Plain-language guide for non-developer operators
  lessons/          The 4-lesson curriculum
__tests__/          Vitest suites + 25 labeled fixtures
```

---

## Configuration

See [`.env.example`](.env.example) for the canonical list. Highlights:

```env
STORAGE_DATABASE_URL=             # Postgres (pooled)
STORAGE_DATABASE_URL_UNPOOLED=    # direct — migrations + checkpointer DDL
GEMINI_API_KEY=                   # testing LLM
ANTHROPIC_API_KEY=                # production LLM
LANGSMITH_API_KEY=                # optional — tracing is fail-soft
NEXTAUTH_SECRET=                  # operator dashboard
ADMIN_EMAIL=                      # the one operator allowed to sign in
TRIAGE_INGEST_SECRET=             # HMAC secret for the /api/triage/start webhook
SENTRY_DSN=                       # optional: Better Stack error monitoring (server)
NEXT_PUBLIC_SENTRY_DSN=           # optional: the same DSN, browser side
HONEYCOMB_INGEST_API_KEY_SECRET=  # optional: Honeycomb distributed tracing
BETTERSTACK_HEARTBEAT_URL=        # optional: run heartbeat (dead-run detection)
```

LangSmith is on by default but the app runs fine with `LANGSMITH_API_KEY` unset:
failures are soft, a console warning rather than a crash.

Production migrations run themselves: a push to `main` that changes `db/migrations/` runs
[`.github/workflows/migrate-production.yml`](.github/workflows/migrate-production.yml)
(`npm run db:migrate:prod` with the `NEON_DIRECT_URL` repository secret). The manual fallback
and the one-time secret setup are in [`docs/01-operations.md`](docs/01-operations.md).

### Distributed tracing (Honeycomb)

OpenTelemetry tracing exports to **Honeycomb** via `@vercel/otel`
([`otel.config.ts`](otel.config.ts)), inert unless `HONEYCOMB_INGEST_API_KEY_SECRET`
(fallback `HONEYCOMB_API_KEY`) is set. Service name is `witus-triage-agent`. The
config is registered from [`instrumentation.ts`](instrumentation.ts) **before** the
Sentry configs load — whoever registers the global tracer provider first wins, and
Sentry is told to stand down via `skipOpenTelemetrySetup` in
`sentry.server.config.ts`. `/api/health` spans are dropped at the sampler, because
uptime monitors probe that route around the clock and those requests must not spend
Honeycomb's free-tier event budget.

Each triage run is a root span
([`lib/otel-tracing.ts`](lib/otel-tracing.ts)); every LLM call inside the graph
becomes a child span with model, provider, token counts and error class — never
prompts, completions, or submission content
([`lib/otel-llm-callback.ts`](lib/otel-llm-callback.ts)). When WitUS Inbox forwards
a stored W3C `traceparent` with a submission, the run joins the submission's
original cross-service trace — one waterfall from the original form submit, through
the Inbox, to this agent's LLM calls; without one, the run starts its own. At the
end of each **successful** processing run the agent pings a Better Stack heartbeat
at `BETTERSTACK_HEARTBEAT_URL` ([`lib/heartbeat.ts`](lib/heartbeat.ts)), inert
without the var — a missed ping, not an error report, is the dead-run signal. A run
where classify, propose, or the draft fell back to its fail-soft default
([`agent/fail-soft.ts`](agent/fail-soft.ts)) is degraded, not successful: it gets a
`degraded` audit row and a "Needs attention" badge, and does not ping.

### Error monitoring

Crashes can be reported to **Better Stack**, which ingests the standard
`@sentry/nextjs` SDK (so the env vars say `SENTRY_*` while the DSN points at Better
Stack, and switching vendors is a DSN change with no code change). It is **inert
until a DSN is set**: with `SENTRY_DSN` / `NEXT_PUBLIC_SENTRY_DSN` unset, `init()`
never runs, nothing is collected, and nothing is sent.

Because this app triages **other people's** submissions and holds six providers'
LLM keys, the `beforeSend` scrub in [`lib/sentry-scrub.ts`](lib/sentry-scrub.ts) is
deliberately aggressive:

- the **request body is dropped in full**, because it is a member of the public's message,
  and it is never what tells you why the code threw;
- **provider keys are redacted by shape as well as by label** (`sk-`, `sk-ant-`,
  `AIza`, `lsv2_`, `Bearer`, JWTs, connection-string credentials), because a
  failing provider SDK often puts an unlabelled key straight into its error message;
- cookies, auth headers and the HMAC signature headers are removed, `query_string`
  is scrubbed separately from `url`, and the whole query is dropped for
  `/api/auth/**` (magic-link tokens live there);
- breadcrumbs, `extra`, `tags`, `contexts` and stack-frame locals are walked
  **key-aware**, so an object whose inner field names we cannot predict is still
  protected. `contexts.trace` is left alone so events still correlate.

Run-ids, route paths, status codes and provider names all survive: the scrub is
guarded in both directions by `__tests__/lib/sentry-scrub.test.ts` (redaction **and**
counter-assertions against over-redaction), plus an inertness test.
Errors are tagged `triage.surface` = `webhook` | `api` | `ui`, because a machine-to-machine
webhook failure has nobody watching a screen.

### Uptime monitoring: point monitors at `/api/health`, not at `/`

**Point every uptime monitor (Better Stack and anything else) at
`https://<host>/api/health`.** A monitor aimed at `/` can be served a 200 out of the CDN
cache while Postgres is unreachable, so the green check proves only that the CDN is up.

`GET /api/health` (and `HEAD`, for monitors configured that way) runs on every request and
really touches the app's one hard dependency: a single `select 1` through the same
Postgres pool the app itself uses. That one query proves env config, DNS, TLS, credentials
and the pool are all working. There is no cached layer in front of it: the route is
`force-dynamic` with `revalidate = 0` and answers with
`Cache-Control: no-store, no-cache, must-revalidate, max-age=0`.

Healthy, `200`:

```json
{
  "ok": true,
  "service": "witus-triage-agent",
  "checks": { "database": "ok" },
  "time": "2026-07-31T16:10:04.579Z"
}
```

Unhealthy, `503`, always this exact body whatever went wrong:

```json
{ "ok": false, "error": "dependency_unavailable" }
```

Alert on any non-200, or on `ok !== true`.

The endpoint is public and unauthenticated, so it is written to give away nothing:

- **The raw error never escapes.** The `catch` has no binding at all, so there is no error
  object in scope to serialize. A connection-string password, an internal hostname or an
  env-validation message cannot reach the body, and the log line records the fixed code
  `dependency_unavailable`, never `err.message`.
- **No submission data, ever.** Not a row, not a field, and no count of runs, submissions
  or waitlist entries. This app processes other apps' submissions (submitter emails,
  names, free-text payloads), and a number that implies volume is itself a leak.
- **No provider or configuration detail.** The success body is a fixed shape with no
  env-derived value in it.
- **It calls no LLM provider and no third-party API.** A vendor outage must not redden the
  monitor, provider SDK errors routinely carry the API key in their message, and a probe
  that costs money every minute is a probe you turn off.
- **It cannot hang.** The database probe is capped at a 4 second timeout, and a config
  problem (a missing or malformed `STORAGE_DATABASE_URL`) returns the same honest 503
  rather than a 500, because `db/client` is imported dynamically inside the try block.

---

## Testing

```bash
npm test          # offline suite: no .env.local, no network, no DB (see __tests__/setup.ts)
npm run test:live # opt-in: loads .env.local, runs live-LLM + DB tests (TRIAGE_LIVE_TESTS=1)
npm run eval      # classification accuracy on the 25-fixture set -> EVAL.md
```

`npm run eval` runs the classifier against all 25 hand-labeled fixtures and writes
[`EVAL.md`](EVAL.md). The PRD's acceptance bar is ≥ 80% accuracy; the current measured
result is **100% (25/25)** on Claude Sonnet 4.6. The eval is hardened: an infrastructure
failure (an exhausted quota, a bad key) aborts loudly instead of being scored as a wrong
answer, so the number is never a false negative.
[`__tests__/agent/graph.test.ts`](__tests__/agent/graph.test.ts) proves the approval
gate: the graph pauses with no execution, and only a resume produces one.

### E2E + accessibility CI

Playwright specs live in [`e2e/`](e2e/); the gate runs in
[`.github/workflows/e2e.yml`](.github/workflows/e2e.yml) on `deployment_status` — it
tests the **real Vercel deployment URL** (preview → full suite, production →
`@smoke` only), so CI needs no secrets, database, or env. The suite runs desktop
plus a 360px mobile project, and every covered page must pass an axe check with
**zero serious or critical WCAG A/AA violations** — the gate is strict on purpose;
fix the page, not the gate.

- Local runs: `PLAYWRIGHT_BASE_URL=<url> npx playwright test` (drives installed
  Chrome via `channel: "chrome"`; Playwright's bundled chromium doesn't support
  macOS 13).
- If the Vercel project enables Deployment Protection, set the project's
  "Protection Bypass for Automation" secret as the `VERCEL_AUTOMATION_BYPASS_SECRET`
  Actions secret; public previews need nothing.
- **Synthetic traffic is tagged, not hidden**: every request the suite makes carries
  `x-witus-origin-test: playwright-synthetic`, which the OTel layer surfaces as the
  `witus.origin_test` span attribute — Honeycomb queries (and logs/analytics) can
  include or exclude test traffic. Absent header = attribute absent = real user.

---

## A real bug, found in a trace

Early on, every classification came back `category: "other"`, `confidence: 0`, and the
runs did not error, so the test suite stayed green. The `classify` node is fail-soft: on
an LLM error it returns an `"other"` fallback so one bad input cannot crash the graph.
That safety net was silently catching *every* call.

The LangSmith trace made it obvious: the model-call span carried the real error,
*"Your credit balance is too low to access the Anthropic API."* Not a code bug; an
unfunded key. But the point stands: the failure was invisible to assertions on the output
and visible in the trace. [Lesson 4](docs/lessons/04-observability.md) walks through it.

---

## Why this exists

WitUS is a small ecosystem of products built under one idea: live long, work free. The
"work free" part stops being free when every product creates inbox load only one person
can answer. This agent is infrastructure that pays back the time it took to build.

It is also a portfolio piece. If you are wiring your first LangGraph and hit a wall on
state, tools, or the interrupt, the four lessons are how I would have wanted to learn it.

---

## License

MIT. See [LICENSE](LICENSE). Fork it, ship it, teach from it. Attribution appreciated,
not required.

Part of the WitUS ecosystem, © B4C LLC, an AwesomeWebStore.com brand.
