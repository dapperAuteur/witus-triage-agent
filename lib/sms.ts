import "server-only";
import { randomUUID } from "node:crypto";
import { getEnv } from "./env";

// Mobile Text Alerts API v3.
// https://developers.mobile-text-alerts.com/api-reference/send
// Ported from witus-inbox/lib/sms.ts — same ecosystem SMS integration.
const MTA_ENDPOINT = "https://api.mobile-text-alerts.com/v3/send";

export interface SmsArgs {
  text: string;
  recipients?: string[];
  /**
   * Idempotency token, sent as `X-Request-Id`. MTA's send docs: include an
   * `X-Request-Id` header with an alphanumeric value; re-sending a request
   * with the same id is detected as a duplicate and answered with
   * `409 Conflict` instead of a second send. Pass a key derived from the run
   * and action (`smsIdempotencyKey`) so a retry of the same approval can never
   * text twice. A random one is generated when absent.
   */
  requestId?: string;
}

/**
 * What happened to the text:
 *   - `sent`: MTA accepted it and returned a `messageId`. The only status
 *     that counts as a new send (W5: no message id, no "sent").
 *   - `duplicate`: MTA answered 409 for this `X-Request-Id`, so an earlier
 *     request with the same key already did the send. Nothing new went out.
 *   - `dry_run`: outside production with no key or recipients. Logged, not
 *     sent, and NOT reported as success.
 *   - `failed`: refused, errored, or accepted without a message id.
 */
export type SmsStatus = "sent" | "duplicate" | "dry_run" | "failed";

export interface SmsResult {
  /** True only for `sent` with a `messageId`. */
  ok: boolean;
  status: SmsStatus;
  /** MTA's `data.messageId`, present only when `status` is `sent`. */
  messageId?: string;
  /** The `X-Request-Id` used (absent for a dry run). */
  requestId?: string;
  /** An error code or short reason when not sent. */
  detail?: string;
}

const REQUEST_ID_RE = /^[A-Za-z0-9]{1,64}$/;

export async function sendSms(args: SmsArgs): Promise<SmsResult> {
  const env = getEnv();
  const apiKey = env.MOBILE_TEXT_ALERTS_API_KEY;
  const envRecipients = parseRecipients(env.MOBILE_TEXT_ALERTS_RECIPIENTS);
  const recipients = args.recipients ?? envRecipients;

  if (!apiKey || recipients.length === 0) {
    if (process.env.VERCEL_ENV === "production") {
      console.error(
        "[sms] refusing to send: MOBILE_TEXT_ALERTS_API_KEY or recipients missing in production",
      );
      return { ok: false, status: "failed", detail: "mta creds missing in production" };
    }
    // Dev / unconfigured: log instead of sending so the agent still runs, but
    // say so. A dry run is not a send (W5).
    console.warn(
      "[sms] MOBILE_TEXT_ALERTS_API_KEY or recipients missing. Dry run: nothing sent.",
    );
    console.log("[sms:dry-run]", {
      text: args.text,
      recipientCount: recipients.length,
    });
    return { ok: false, status: "dry_run", detail: "dry-run" };
  }

  const requestId = args.requestId ?? randomUUID().replace(/-/g, "");
  if (!REQUEST_ID_RE.test(requestId)) {
    // MTA documents the id as alphanumeric; refuse rather than guess how it
    // treats anything else.
    return { ok: false, status: "failed", detail: "invalid-request-id" };
  }

  try {
    const res = await fetch(MTA_ENDPOINT, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "X-Request-Id": requestId,
      },
      body: JSON.stringify({ message: args.text, subscribers: recipients }),
      cache: "no-store",
    });
    // 409: MTA already accepted a request with this X-Request-Id; that earlier
    // request did the send. No duplicate, and no new message id.
    if (res.status === 409) {
      return { ok: false, status: "duplicate", requestId, detail: "duplicate-suppressed" };
    }
    if (!res.ok) {
      const errBody = (await res.json().catch(() => ({}))) as {
        type?: string;
        message?: string;
      };
      return {
        ok: false,
        status: "failed",
        requestId,
        detail: errBody.type ?? `mta-${res.status}`,
      };
    }
    const body = (await res.json().catch(() => ({}))) as {
      success?: boolean;
      data?: { messageId?: string };
    };
    const messageId = body.data?.messageId;
    if (typeof messageId !== "string" || messageId.length === 0) {
      // A 2xx without a message id is not proof of a send (W5).
      return { ok: false, status: "failed", requestId, detail: "mta-no-message-id" };
    }
    return { ok: true, status: "sent", messageId, requestId };
  } catch (err) {
    const code = err instanceof Error ? err.name : "UnknownError";
    return { ok: false, status: "failed", requestId, detail: `mta-fetch-${code}` };
  }
}

function parseRecipients(raw: string | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (v): v is string => typeof v === "string" && /^\+\d{7,15}$/.test(v),
    );
  } catch {
    return [];
  }
}
