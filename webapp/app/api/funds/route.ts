import { apiError } from "@/lib/api/api-error";
import { NextRequest, NextResponse } from "next/server";
import { requireSessionUser } from "@/lib/auth/require-user";
import { loadFundsBundle } from "@/lib/funds/load";
import type { Fund } from "@/lib/funds/types";
import { createAuthedSupabaseClient } from "@/lib/supabase/authed";
import { isSupabaseAuthConfigured } from "@/lib/supabase/env";
import { saveFundsConfig } from "@/lib/funds/save";
import { saveErrorStatus } from "@/lib/sync/save-error";
import { withRequestId } from "@/lib/api/with-request-id";

export const GET = withRequestId(async function GET() {
  if (!isSupabaseAuthConfigured()) {
    return NextResponse.json({ configured: false, funds: [], totals: null });
  }

  const auth = await requireSessionUser();
  if ("response" in auth) return auth.response;
  const { user } = auth;

  try {
    const supabase = await createAuthedSupabaseClient();
    const bundle = await loadFundsBundle(supabase, user.id);
    return NextResponse.json({ configured: true, ...bundle });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Failed to load funds";
    console.error("[api/funds] GET failed", msg);
    return apiError("api/funds", msg, { fallback: "Failed to load funds" });
  }
});

/** `deletedIds` are the only rows ever deleted; omission from `funds` never deletes. */
type PutBody = { funds?: Partial<Fund>[]; deletedIds?: string[] };

export const PUT = withRequestId(async function PUT(req: NextRequest) {
  if (!isSupabaseAuthConfigured()) {
    return NextResponse.json({ error: "Auth not configured" }, { status: 503 });
  }

  const auth = await requireSessionUser();
  if ("response" in auth) return auth.response;
  const { user } = auth;

  let body: PutBody;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const supabase = await createAuthedSupabaseClient();
  const incoming = body.funds ?? [];

  try {
    await saveFundsConfig(supabase, user.id, incoming, body.deletedIds);
  } catch (e) {
    return apiError("api/funds", e, { status: saveErrorStatus(e), fallback: "Failed to save funds" });
  }

  console.info("[api/funds] PUT ok", { userId: user.id, count: incoming.length });
  const bundle = await loadFundsBundle(supabase, user.id);
  return NextResponse.json({ configured: true, ...bundle });
});
