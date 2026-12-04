/**
 * sendSms: a send needs a message id, a dry run is not a success, and the
 * idempotency key reaches the provider (guardrail gaps W4 + W5, task 21).
 *
 * `fetch` is a stub and every credential is a fake set by the test, so nothing
 * leaves the machine.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const fetchMock = vi.fn();
const KEY = "a1b2c3d4e5f60718293a4b5c6d7e8f90";

async function load() {
  vi.resetModules();
  return import("@/lib/sms");
}

function configure() {
  process.env.MOBILE_TEXT_ALERTS_API_KEY = "fake-test-key";
  process.env.MOBILE_TEXT_ALERTS_RECIPIENTS = JSON.stringify(["+15555550100"]);
}

describe("sendSms", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockReset();
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    delete process.env.MOBILE_TEXT_ALERTS_API_KEY;
    delete process.env.MOBILE_TEXT_ALERTS_RECIPIENTS;
    delete process.env.VERCEL_ENV;
  });

  it("reports a dry run, not success, when the key is missing outside production", async () => {
    const { sendSms } = await load();
    const result = await sendSms({ text: "hi", requestId: KEY });
    expect(result).toMatchObject({ ok: false, status: "dry_run" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("fails when the key is missing in production", async () => {
    process.env.VERCEL_ENV = "production";
    const { sendSms } = await load();
    const result = await sendSms({ text: "hi", requestId: KEY });
    expect(result).toMatchObject({ ok: false, status: "failed" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("counts a send only with a message id, and sends the key as X-Request-Id", async () => {
    configure();
    fetchMock.mockResolvedValue(
      Response.json({ success: true, data: { messageId: "mta-123", totalSent: 1 } }),
    );
    const { sendSms } = await load();
    const result = await sendSms({ text: "hi", requestId: KEY });

    expect(result).toEqual({ ok: true, status: "sent", messageId: "mta-123", requestId: KEY });
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect((init.headers as Record<string, string>)["X-Request-Id"]).toBe(KEY);
  });

  it("does not count a 2xx without a message id as sent", async () => {
    configure();
    fetchMock.mockResolvedValue(Response.json({ success: true, data: {} }));
    const { sendSms } = await load();
    const result = await sendSms({ text: "hi", requestId: KEY });
    expect(result).toMatchObject({ ok: false, status: "failed", detail: "mta-no-message-id" });
  });

  it("reports a 409 for the same key as a duplicate, not a new send", async () => {
    configure();
    fetchMock.mockResolvedValue(new Response(null, { status: 409 }));
    const { sendSms } = await load();
    const result = await sendSms({ text: "hi", requestId: KEY });
    expect(result).toMatchObject({ ok: false, status: "duplicate" });
    expect(result.messageId).toBeUndefined();
  });

  it("refuses a non-alphanumeric request id without calling the provider", async () => {
    configure();
    const { sendSms } = await load();
    const result = await sendSms({ text: "hi", requestId: "not-alpha-numeric!" });
    expect(result).toMatchObject({ ok: false, status: "failed", detail: "invalid-request-id" });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
