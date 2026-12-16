import { NextResponse } from "next/server";
import {
  getStoredSettings,
  providerOverride,
  updateSettings,
} from "@/lib/settings";
// The body schema is built from TRIAGE_PROVIDERS in lib/settings-schema.ts,
// so adding or removing a provider in one place propagates here.
import { settingsSchema } from "@/lib/settings-schema";
import { getOperatorEmail } from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Env context the dashboard needs to render correctly. */
function envContext() {
  return {
    envProviderOverride: providerOverride(),
    hasLangsmithKey: Boolean(process.env.LANGSMITH_API_KEY),
  };
}

/** GET /api/admin/settings — current configuration + env context. */
export async function GET(): Promise<NextResponse> {
  if (!(await getOperatorEmail())) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  try {
    const settings = await getStoredSettings();
    return NextResponse.json({ settings, ...envContext() });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

/** PUT /api/admin/settings — replace the configuration (full object). */
export async function PUT(request: Request): Promise<NextResponse> {
  if (!(await getOperatorEmail())) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = settingsSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid settings", issues: parsed.error.issues },
      { status: 400 },
    );
  }

  try {
    const settings = await updateSettings(parsed.data);
    return NextResponse.json({ settings, ...envContext() });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
