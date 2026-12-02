# Quickstart: Durable HITL Interrupts with Postgres Checkpointer

> **Your human-in-the-loop agent silently loses state when the worker restarts.
> Here's the 10-line fix.**

A 30–45 minute, single-notebook Quickstart. You will run a human-in-the-loop
(HITL) LangGraph agent that pauses on `interrupt()`, watch it **lose the paused
state** when the process restarts under the default in-memory checkpointer, then
swap in `PostgresSaver` and watch the **exact same thread resume across a real
process restart**. Four lessons, one notebook, one local Postgres. No Docker needed.

This is a **Quickstart**: a tour of *one* product surface: LangGraph's
`PostgresSaver` checkpointer paired with `interrupt()`. It is action-first. Every
lesson ends with the surface visibly doing something.

---

## ⛔ What this Quickstart will NOT cover

This list is load-bearing. A Quickstart earns its length by what it refuses to
teach. We are **not** covering:

- **A TypeScript track.** Python only. The LangGraph TS API has the same shape
  (the `witus-triage-agent` repo this course lives in *is* the TS version), so you
  can transfer the pattern yourself.
- **Alternative checkpointers** (SQLite, Redis, in-memory persistence, custom
  `BaseCheckpointSaver`). Postgres only.
- **Eval datasets / `pytest`-driven evaluation.** The verify step in Lesson 4 is
  manual: find the run in LangSmith, confirm the trace is continuous.
- **Multi-tenant auth.** Single-tenant local demo. No login, no per-user threads.
- **The architectural decision framework** for chain-vs-graph. That is
  Project-tier material (`docs/lessons/01-chain-to-graph.md` in this repo).
- **State-design discipline.** Also Project-tier
  (`docs/lessons/02-agent-state.md`).
- **The full LangGraph tools tour.** Only `interrupt()` survives here. The rest
  is `docs/lessons/03-tools-and-approval.md`.
- **An observability essay.** Lesson 4 is "find the run, see it's continuous,"
  not a tracing tutorial (`docs/lessons/04-observability.md` is the essay).
- **Cloud-hosted Postgres / production hardening.** One local Postgres only.
- **The reflection-loop pattern**: that is the Foundation course
  (`wanderlearn-field-reporter`).
- **The per-agent RAG pattern**: that is the Project course
  (`centenarian-coach-multiagent`).

If you want any of those, the pointer is right there. This course is *only*
durability.

---

## What you'll build

A four-node triage graph (`intake → propose → human_approval → finalize`), a
deliberately minimal version of the production
[WitUS Triage Agent](../../../agent/graph.ts) that ships in this repo. The
`human_approval` node calls `interrupt()`. You will prove that:

1. Under `MemorySaver`, a worker restart **destroys** the paused thread.
2. Under `PostgresSaver`, a worker restart **preserves** it: a brand-new process
   resumes the exact thread by id.
3. The whole episode shows up as **one continuous trace** in LangSmith.

The graph uses **deterministic nodes (no LLM call)**. Durability is a property of
the *checkpointer*, not the model, so an API key would only add friction. Adding a
real model node is a one-liner; see [`migration-checklist.md`](./migration-checklist.md).

---

## Course outline (1 notebook · 4 lessons · ~35 min)

Open [`durable-hitl-quickstart.ipynb`](./durable-hitl-quickstart.ipynb) and run
top to bottom.

| Lesson | ~Time | The surface does something |
|:--|:--:|:--|
| **1. The crash test** | 5 min | Run the HITL agent with `MemorySaver`, pause on `interrupt()`, kill the process, try to resume in a fresh process: **the state is gone.** |
| **2. Swap to the Postgres checkpointer** | 10 min | Point `DB_URI` at your local Postgres, swap `MemorySaver → PostgresSaver` (≈10 lines), rerun the same crash test: **the fresh process resumes the thread.** |
| **3. Durable interrupt patterns** | 10 min | *What* lives in the checkpointer vs in memory; why an `interrupt()` node must re-run from its first line and stay idempotent; the real rule taken from the triage codebase. |
| **4. Verify in LangSmith** | 5 min | Find the interrupted thread, confirm the resume is stitched into **one continuous trace** across the crash. |

Lessons 3 and 4 are kept distinct because they answer different questions
("*why* does it survive?" vs "*show me* it survived"). The Quickstart does not
split further.

### Optional / bonus steps

The core crash-test → fix → verify path runs with just Python + Postgres. Three
steps are **optional**, tagged inline in the notebook as "(Optional — bonus
footage)" and filmed as bonus footage in [`video/video-script.md`](./video/video-script.md) §6:

1. **LangSmith verification (Lesson 4).** Needs a `LANGSMITH_API_KEY`; skips
   automatically without one. To do it: set the key in `.env` and rerun Lesson 2.
2. **Peek at the checkpoint rows in Postgres (Lesson 2).** A "see the proof"
   `SELECT`: satisfying, not required.
3. **Swap in a real LLM node (end-of-notebook bonus).** Ships **commented out**
   with instructions, so the core demo needs no model API key.

---

## Setup (do this first; the surface responds in Lesson 1)

```bash
# 1. Python deps (3.11+). A virtualenv is recommended.
pip install -r requirements.txt

# 2. Start a local Postgres and make the course database (used from Lesson 2 on).
#    Homebrew shown; see "Pick a Postgres" below for Postgres.app or Docker.
brew services start postgresql@16   # or whichever postgresql@N you have installed
createdb durable_hitl

# 3. Copy env. DB_URI already points at durable_hitl on localhost; add your
#    LangSmith key only if you want Lesson 4.
cp .env.example .env

# 4. Launch the notebook.
jupyter notebook durable-hitl-quickstart.ipynb
```

You need **Python 3.11+** and **a local Postgres**. You do **not** need an LLM
API key. LangSmith is optional: the notebook runs without it; Lesson 4 is the
only part that uses it, and it fails soft if the key is missing.

### Pick a Postgres (no Docker required)

The notebook only cares about the `DB_URI` connection string: *anything* serving
Postgres at that URI works. The default in `.env.example` is
`postgresql://localhost:5432/durable_hitl?sslmode=disable`, a database named
`durable_hitl` on a native local server. Homebrew and Postgres.app serve Postgres
under your macOS username with trust auth on localhost, so no password is needed.
The notebook's `make_checkpointer("postgres")` runs `setup()` and creates the
checkpoint tables for you. Tested with PostgreSQL 14 on 2026-12-01; 14 or newer works.

**Option A: Homebrew Postgres** (the default path):
```bash
brew install postgresql@16          # skip if you already have a postgresql@N
brew services start postgresql@16
createdb durable_hitl
```

**Option B: Postgres.app** (native macOS app, no Homebrew):
1. Download from https://postgresapp.com, move to Applications, click **Initialize**.
2. Run `createdb durable_hitl` (Postgres.app's command-line tools must be on your PATH;
   the app's docs show how), or create the database from the app's `psql`.

**Option C: Docker** (optional; only if you already use it). `docker compose up -d --wait`
starts the container in `docker-compose.yml`. Then set
`DB_URI=postgresql://postgres:postgres@localhost:5432/postgres?sslmode=disable` in `.env`.

**Clean slate between runs** (what the video's pre-flight uses):
```bash
dropdb --if-exists durable_hitl && createdb durable_hitl
```
With Docker instead: `docker compose down -v && docker compose up -d --wait`.

### Forking this into your own repo

Everything in this directory is self-contained and MIT-licensed. Copy the three
files (the notebook, `requirements.txt`, and
[`migration-checklist.md`](./migration-checklist.md)) into your own project and
you have a working durable-HITL starter. The migration checklist walks you
through pointing it at your own agent.

---

## Attribution

The notebook scaffold (the cell structure, the `requirements.txt` shape, and the
"find your run in LangSmith" pattern used in Lesson 4) is **derived from
`langchain-ai/intro-to-langsmith` (MIT)** (LangChain, n.d.-a). Everything
else (the crash test, the `PostgresSaver` + `docker-compose` swap, the durable
interrupt-patterns lesson, and the migration checklist) is original to this
course.

This Quickstart is course #2 of 3 in a LangChain Academy portfolio. Siblings:
the Project course (`centenarian-coach-multiagent`) and the Foundation course
(`wanderlearn-field-reporter`).

---

## References

LangChain. (n.d.-a). *Intro to LangSmith* [Course notebooks]. GitHub.
https://github.com/langchain-ai/intro-to-langsmith

LangChain. (n.d.-b). *Add persistence (memory)* [LangGraph how-to guide].
https://langchain-ai.github.io/langgraph/how-tos/persistence/

LangChain. (n.d.-c). *How to add human-in-the-loop with interrupt*
[LangGraph how-to guide].
https://langchain-ai.github.io/langgraph/how-tos/human_in_the_loop/

LangChain. (n.d.-d). *PostgresSaver* [LangGraph checkpoint-postgres reference].
https://langchain-ai.github.io/langgraph/reference/checkpoints/

The PostgreSQL Global Development Group. (2024). *PostgreSQL 16 documentation:
Chapter 13, Concurrency control*.
https://www.postgresql.org/docs/16/mvcc.html
