# FAQ & troubleshooting

## A run says it failed. What now?

Open the run and read the **audit trail**: it records what went wrong. Most failures are
temporary (a service was briefly unavailable). Nothing is lost; the message stays on
record, and you can revisit it.

## A run says "Approved, but not finished."

The run was approved but never recorded a result (the server stopped partway). It can't be
approved a second time, on purpose: that is how a text alert never goes out twice. Check the
audit trail, and your phone if it was a text, then do the step by hand if it didn't happen.

## Approving twice, or in two tabs

Only the first decision counts. A second click, or the same run approved in another tab, is
turned away with "already decided", and nothing runs again.

## A text alert says "Dry run."

Outside production, with no Mobile Text Alerts key or recipients set, the agent logs the text
instead of sending it, and the run shows **Failed: Dry run: no text was sent**. A text only
counts as sent when the provider returns a message id, which the run page shows.

## The agent picked the wrong category.

Use **Edit** or **Reject**: your decision always wins. The agent only proposes; it never
acts on its own, so a wrong guess never causes a wrong action unless you approve it.

## Can the agent send something without me?

No. The agent pauses at your approval and stays paused, across page reloads and even
server restarts, until you act. Execution is unreachable except through an approval.

## Working offline

The app keeps a copy of itself on your device, so you can open the dashboard and review the
last queue you loaded with no connection. **Making a decision needs to be online**: that's
deliberate, so an approval is never sent by accident. When you're offline, those buttons are
disabled with a clear notice rather than failing silently.

## How do I read the deep technical trace?

Each run links to its full trace (in LangSmith) from the run detail page. You won't usually
need it. It's there for debugging an unexpected result.

## Something else is off.

Email **bam@awews.com**.

---

← Back to the [operator guide index](README.md).
