import { apiError } from "@/lib/api/api-error";
import { NextRequest, NextResponse } from "next/server";
import { requireSessionUser } from "@/lib/auth/require-user";
import {
  loadRecurringSubscriptions,
  saveRecurringSubscriptions,
} from "@/lib/recurring/load";
import type { RecurringSubscription } from "@/lib/types";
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
  const items = await loadRecurringSubscriptions(supabase, user.id);
  return NextResponse.json({ configured: true, items, subscriptions: items });
});

export const PUT = withRequestId(async function PUT(req: NextRequest) {
  if (!isSupabaseAuthConfigured()) {
    return NextResponse.json({ error: "Auth not configured" }, { status: 503 });
  }

  const auth = await requireSessionUser();
  if ("response" in auth) return auth.response;
  const { user } = auth;

  let body: { items?: RecurringSubscription[]; deletedIds?: string[] };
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
    const items = await saveRecurringSubscriptions(supabase, user.id, body.items, body.deletedIds);
    console.info("[api/recurring-subscriptions] PUT", { userId: user.id, count: items.length });
    return NextResponse.json({ items });
  } catch (e) {
    const fallback = "Failed to save subscriptions";
    return apiError("api/recurring-subscriptions", e, { status: saveErrorStatus(e), fallback });
  }
});
