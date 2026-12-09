// The WitUS Inbox (witus-inbox app/api/ingest/route.ts) refuses the WHOLE
// submission with a 400 when submitter_email fails zod 4's
// z.string().email().max(255) or submitter_name is empty. Before 2026-12-09
// the waitlist checked the address with z.string().email() and no cap, and the
// after() callback discarded the send's result, so a refused signup vanished
// without a log line. Each test names the old behavior it would have caught.
//
// The real sender runs here: the offline setup's fetch throws, and the tests
// that need a response stub fetch themselves.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { isInboxEmail, toInboxSubmission } from "@/lib/inbox-contract";

const OLD_CHECK = z.string().email();
const LONG_EMAIL = `${"a".repeat(251)}@x.io`; // 256 characters, one over the cap

const mocks = vi.hoisted(() => ({
  afterCallbacks: [] as Array<() => Promise<void>>,
  inserted: [] as string[],
}));

vi.mock("@/lib/waitlist", () => ({
  addToWaitlist: async (email: string) => {
    mocks.inserted.push(email);
  },
}));
vi.mock("@/lib/env", () => ({ getEnv: () => ({ ADMIN_EMAIL: "admin@example.com" }) }));
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  after: (fn: () => Promise<void>) => {
    mocks.afterCallbacks.push(fn);
  },
}));

const ENV_KEYS = ["INBOX_INGEST_URL", "INBOX_INGEST_SECRET", "INBOX_SOURCE_SLUG"] as const;
const savedEnv: Record<string, string | undefined> = {};
const realFetch = globalThis.fetch;
let errorSpy: ReturnType<typeof vi.spyOn>;
let logSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  for (const k of ENV_KEYS) savedEnv[k] = process.env[k];
  process.env.INBOX_INGEST_URL = "https://inbox.test/api/ingest";
  process.env.INBOX_INGEST_SECRET = "x".repeat(32);
  process.env.INBOX_SOURCE_SLUG = "witus-triage-agent";
  mocks.afterCallbacks.length = 0;
  mocks.inserted.length = 0;
  errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
  globalThis.fetch = realFetch;
  vi.restoreAllMocks();
});

const allLogged = () => JSON.stringify([...errorSpy.mock.calls, ...logSpy.mock.calls]);

function inboxAnswers(status: number, body: unknown): ReturnType<typeof vi.fn> {
  const fake = vi.fn(async () => new Response(JSON.stringify(body), { status }));
  globalThis.fetch = fake as unknown as typeof fetch;
  return fake;
}

const post = (path: string, email: string) =>
  new Request(`http://localhost${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email }),
  });

describe("isInboxEmail: the Inbox's own email rule", () => {
  it("uses the same email pattern as the Inbox's zod (4.3.6)", () => {
    // witus-inbox's lockfile pins zod 4.3.6; this is its regexes.email, read 2026-12-09.
    // If a zod bump here changes the pattern, this fails: compare it with the Inbox's zod
    // before updating the line, or the app will accept addresses the Inbox refuses.
    expect(z.regexes.email.source).toBe(
      String.raw`^(?!\.)(?!.*\.\.)([A-Za-z0-9_'+\-\.]*)[A-Za-z0-9_+-]@([A-Za-z0-9][A-Za-z0-9\-]*\.)+[A-Za-z]{2,}$`,
    );
  });

  it("refuses a 256-character address, which the old z.string().email() accepted", () => {
    expect(OLD_CHECK.safeParse(LONG_EMAIL).success).toBe(true);
    expect(isInboxEmail(LONG_EMAIL)).toBe(false);
  });

  it.each(["a!b@x.io", "sam@example.c", "a@b", "", "  "])("refuses %j", (addr) => {
    expect(isInboxEmail(addr)).toBe(false);
  });

  it.each(["sam@example.com", `${"a".repeat(250)}@x.io`])("accepts %s", (addr) => {
    expect(isInboxEmail(addr)).toBe(true);
  });
});

describe("toInboxSubmission: the one shaping step before the send", () => {
  it("omits a blank or whitespace-only name and a refused email", () => {
    const shaped = toInboxSubmission({
      form_type: "waitlist-signup",
      submitter_name: "   ",
      submitter_email: LONG_EMAIL,
      payload: {},
    });
    expect(shaped).not.toHaveProperty("submitter_name");
    expect(shaped).not.toHaveProperty("submitter_email");
  });

  it("never cuts a name in the middle of a character", () => {
    // 128 emoji are 256 UTF-16 units; a plain slice(0, 255) ends on a lone high
    // surrogate, which is not valid text once it reaches the Inbox's database.
    const name = toInboxSubmission({
      form_type: "x",
      submitter_name: "\u{1F600}".repeat(128),
      payload: {},
    }).submitter_name;
    expect(name).toBe("\u{1F600}".repeat(127));
    expect(/[\uD800-\uDBFF]$/.test(name ?? "")).toBe(false);
  });

  it("trims, caps, and allows only normal or high priority", () => {
    const shaped = toInboxSubmission({
      form_type: "f".repeat(200),
      submitter_name: ` ${"n".repeat(400)} `,
      submitter_email: " sam@example.com ",
      priority: "urgent" as unknown as "high",
      payload: { a: 1 },
    });
    expect(shaped.form_type).toHaveLength(120);
    expect(shaped.submitter_name).toHaveLength(255);
    expect(shaped.submitter_email).toBe("sam@example.com");
    expect(shaped.priority).toBe("normal");
    expect(shaped.payload).toEqual({ a: 1 });
  });
});

describe("submitToInbox: never silent, never logs the address", () => {
  it("logs a refusal with form_type and http_status", async () => {
    inboxAnswers(400, { ok: false });
    const { submitToInbox } = await import("@/lib/submit-to-inbox");
    const res = await submitToInbox({
      form_type: "waitlist-signup",
      submitter_email: "sam@example.com",
      payload: { email: "sam@example.com" },
    });
    expect(res).toMatchObject({ ok: false, status: 400 });
    expect(errorSpy).toHaveBeenCalledWith("[inbox] refused", {
      source: "witus-triage-agent",
      form_type: "waitlist-signup",
      http_status: 400,
    });
    expect(allLogged()).not.toContain("sam@example.com");
  });

  it("catches a thrown fetch and logs status 0", async () => {
    // The offline setup's fetch throws, like a DNS or TLS failure would.
    const { submitToInbox } = await import("@/lib/submit-to-inbox");
    const res = await submitToInbox({ form_type: "waitlist-signup", payload: {} });
    expect(res).toMatchObject({ ok: false, status: 0 });
    expect(errorSpy).toHaveBeenCalledWith("[inbox] send threw", {
      source: "witus-triage-agent",
      form_type: "waitlist-signup",
      http_status: 0,
    });
  });

  it("sends the shaped body", async () => {
    const fake = inboxAnswers(201, { ok: true, id: "id" });
    const { submitToInbox } = await import("@/lib/submit-to-inbox");
    await submitToInbox({
      form_type: "waitlist-signup",
      submitter_email: "sam@example.com",
      submitter_name: "",
      payload: {},
    });
    const init = fake.mock.calls[0][1] as RequestInit;
    expect(JSON.parse(String(init.body))).toEqual({
      form_type: "waitlist-signup",
      submitter_email: "sam@example.com",
      priority: "normal",
      payload: {},
    });
  });
});

describe("POST /api/waitlist", () => {
  it("answers 400 for a 256-character address, which the old check stored", async () => {
    const { POST } = await import("@/app/api/waitlist/route");
    const res = await POST(post("/api/waitlist", LONG_EMAIL));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ ok: false, error: "Enter a valid email address." });
    expect(mocks.inserted).toHaveLength(0);
    expect(mocks.afterCallbacks).toHaveLength(0);
  });

  it("stores the trimmed, lowercased address", async () => {
    const { POST } = await import("@/app/api/waitlist/route");
    const res = await POST(post("/api/waitlist", " Sam@Example.com "));
    expect(res.status).toBe(200);
    expect(mocks.inserted).toEqual(["sam@example.com"]);
  });

  it("logs the Inbox refusal from inside after() instead of discarding it", async () => {
    inboxAnswers(400, { ok: false });
    const { POST } = await import("@/app/api/waitlist/route");
    await POST(post("/api/waitlist", "sam@example.com"));
    expect(mocks.afterCallbacks).toHaveLength(1);
    await mocks.afterCallbacks[0]();
    expect(errorSpy).toHaveBeenCalledWith("[inbox] refused", {
      source: "witus-triage-agent",
      form_type: "waitlist-signup",
      http_status: 400,
    });
  });

  it("a thrown fetch inside after() is caught, not an unhandled rejection", async () => {
    const { POST } = await import("@/app/api/waitlist/route");
    await POST(post("/api/waitlist", "sam@example.com"));
    await expect(mocks.afterCallbacks[0]()).resolves.toBeUndefined();
  });
});

describe("POST /api/signin/triage", () => {
  it("answers 400 for an address the waitlist would refuse", async () => {
    const { POST } = await import("@/app/api/signin/triage/route");
    const res = await POST(post("/api/signin/triage", LONG_EMAIL));
    expect(res.status).toBe(400);
  });

  it("still answers denied for a valid non-admin address", async () => {
    const { POST } = await import("@/app/api/signin/triage/route");
    const res = await POST(post("/api/signin/triage", "sam@example.com"));
    expect(await res.json()).toEqual({ outcome: "denied" });
  });
});
