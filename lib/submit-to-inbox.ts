/**
 * Thin wrapper around `sendToInbox`: reads the three `INBOX_*` env vars and
 * falls back to a dev log when any is unset.
 *
 * Reads `process.env` directly (not via `getEnv()`) so the fallback fires in
 * any context (route handler, `after()` continuation) without depending on a
 * separate env getter being initialized first. This file is the only place
 * env-var reads for the outbound Inbox integration live.
 *
 * Note: `INBOX_INGEST_SECRET` (this outbound webhook, agent -> Inbox) is a
 * different secret from `TRIAGE_INGEST_SECRET` (the inbound webhook, Inbox ->
 * agent's /api/triage/start). Two directions, two secrets.
 *
 * Every send is shaped by `toInboxSubmission` (a blank name or an email the
 * Inbox would refuse is left out, lengths capped). The caller runs this inside
 * `after()`, where nobody reads the result, so this wrapper never drops a
 * failure silently: a refusal is logged with form_type and http_status, and a
 * thrown fetch (DNS, TLS, reset) is caught and logged with status 0. Never the
 * address, the body or the secret. No retry: a 4xx is permanent, and the
 * local waitlist row is the copy of record.
 */
import { toInboxSubmission } from "./inbox-contract";
import { sendToInbox, type InboxSubmission, type SendResult } from "./inbox-sender";

export async function submitToInbox(s: InboxSubmission): Promise<SendResult> {
  const url = process.env.INBOX_INGEST_URL;
  const secret = process.env.INBOX_INGEST_SECRET;
  const slug = process.env.INBOX_SOURCE_SLUG;
  if (!url || !secret || !slug) {
    console.log("[inbox] dev-log fallback (env unset):", s.form_type);
    return { ok: false as const, status: 0, detail: "env unset" };
  }
  const shaped = toInboxSubmission(s);
  let result: SendResult;
  try {
    result = await sendToInbox({
      inboxUrl: url,
      hmacSecret: secret,
      sourceSlug: slug,
      submission: shaped,
    });
  } catch {
    console.error("[inbox] send threw", {
      source: slug,
      form_type: shaped.form_type,
      http_status: 0,
    });
    return { ok: false, status: 0, detail: "fetch threw" };
  }
  if (!result.ok) {
    console.error("[inbox] refused", {
      source: slug,
      form_type: shaped.form_type,
      http_status: result.status,
    });
  }
  return result;
}
