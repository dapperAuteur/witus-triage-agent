import { NextResponse } from "next/server";
import { z } from "zod";
import { getEnv } from "@/lib/env";
import { isInboxEmail } from "@/lib/inbox-contract";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Same rule as POST /api/waitlist (the WitUS Inbox's own: zod 4 email AND max
// 255), so an address the waitlist would refuse is refused here, before the
// denied step offers the waitlist.
const BodySchema = z.object({
  email: z
    .string()
    .transform((v) => v.trim().toLowerCase())
    .refine(isInboxEmail),
});

/**
 * POST /api/signin/triage — at sign-in submit time, decide whether an email is
 * the operator (`admin`) or not (`denied`). The custom sign-in form uses this
 * to show a non-admin the waitlist offer *immediately*, before any magic-link
 * email is sent.
 *
 * This is an email-enumeration oracle by design: the admin address is public,
 * and the sign-in UX needs an instant admin/denied answer. The NextAuth
 * `signIn` callback (lib/auth.ts) is the real server-side gate regardless.
 */
export async function POST(request: Request): Promise<NextResponse> {
  const raw: unknown = await request.json().catch(() => null);
  const parsed = BodySchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Enter a valid email address." },
      { status: 400 },
    );
  }

  const adminEmail = (getEnv().ADMIN_EMAIL ?? "").toLowerCase();
  const email = parsed.data.email;
  const outcome = adminEmail && email === adminEmail ? "admin" : "denied";

  return NextResponse.json({ outcome });
}
