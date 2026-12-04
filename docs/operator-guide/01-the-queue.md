# The queue

The **queue** (`/triage`) is your to-do list: every message waiting on your decision.
Each row shows where the message came from, what the agent thinks it is, and a status
badge.

## Status badges

| Badge | Means |
|---|---|
| **Pending approval** (amber) | Waiting on you. This is what fills the queue. |
| **Executed** (emerald) | You approved it and the action ran. |
| **Rejected** (red) | You declined it. Nothing was sent. |
| **Failed** (red) | The action ran into an error. Open it to see why. |

A second red badge, **Needs attention: classify failed** (or propose, or draft reply),
means one of the agent's model calls failed and the run shows a safe default instead of
the agent's work: an "other" category, a "no action" proposal, or a "write this
manually" draft. Read the message yourself before deciding. These runs do not count as
healthy, so the dead-run alarm still fires if every run fails this way.

Every badge pairs a color with a word, so you never have to rely on color alone.

## History

Finished items (executed, rejected, failed) move out of the queue and into
**[History](/triage/history)** (`/triage/history`), newest first. Use it to look back at
what was done and why.

## On your phone

The queue is built mobile-first: tap targets are large and the layout is one column on a
phone. You can clear the queue from anywhere.

## Next

- **[Reading a run](02-reading-a-run.md)**: tap a row to see the full picture.
