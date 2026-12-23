import { apiError } from "@/lib/api/api-error";
import { NextRequest, NextResponse } from "next/server";
import { requireSessionUser } from "@/lib/auth/require-user";
import { loadBnplPlans, saveBnplPlans } from "@/lib/recurring/load";
import type { BnplPlan } from "@/lib/types";
import { createAuthedSupabaseClient } from "@/lib/supabase/authed";
import { isSupabaseAuthConfigured } from "@/lib/supabase/env";
import { saveErrorStatus } from "@/lib/sync/save-error";
import { withRequestId } from "@/lib/api/with-request-id";

export const GET = withRequestId(async function GET() {
  if (!isSupabaseAuthConfigured()) {
    return NextResponse.json({ configured: false, items: [] });
  }

  const auth = await requireSessionUser();
  if ("response" in auth) return auth.response;
  const { user } = auth;

  const supabase = await createAuthedSupabaseClient();
  const items = await loadBnplPlans(supabase, user.id);
  return NextResponse.json({ configured: true, items });
});

export const PUT = withRequestId(async function PUT(req: NextRequest) {
  if (!isSupabaseAuthConfigured()) {
    return NextResponse.json({ error: "Auth not configured" }, { status: 503 });
  }

  const auth = await requireSessionUser();
  if ("response" in auth) return auth.response;
  const { user } = auth;

  let body: { items?: BnplPlan[]; deletedIds?: string[] };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  if (!Array.isArray(body.items)) {
    return NextResponse.json({ error: "items array required" }, { status: 400 });
  }

  const supabase = await createAuthedSupabaseClient();
  try {
    const items = await saveBnplPlans(supabase, user.id, body.items, body.deletedIds);
    console.info("[api/bnpl-plans] PUT", { userId: user.id, count: items.length });
    return NextResponse.json({ items });
  } catch (e) {
    const fallback = "Failed to save BNPL plans";
    return apiError("api/bnpl-plans", e, { status: saveErrorStatus(e), fallback });
  }
});
