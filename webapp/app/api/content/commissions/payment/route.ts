import { apiError } from "@/lib/api/api-error";
import { NextRequest, NextResponse } from "next/server";
import { requireSessionUser } from "@/lib/auth/require-user";
import { payCommissionWeeks } from "@/lib/content/commission-load";
import { loadContentBundle } from "@/lib/content/load";
import type { CommissionPaymentInput } from "@/lib/content/types";
import { createAuthedSupabaseClient } from "@/lib/supabase/authed";
import { isSupabaseAuthConfigured } from "@/lib/supabase/env";
import { withRequestId } from "@/lib/api/with-request-id";

export const POST = withRequestId(async function POST(req: NextRequest) {
  if (!isSupabaseAuthConfigured()) {
    return NextResponse.json({ error: "Auth not configured" }, { status: 503 });
  }

  const auth = await requireSessionUser();
  if ("response" in auth) return auth.response;
  const { user } = auth;

  let body: CommissionPaymentInput;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  }

  try {
    const supabase = await createAuthedSupabaseClient();
    await payCommissionWeeks(supabase, user.id, body);
    return NextResponse.json(await loadContentBundle(supabase, user.id));
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Failed to record the payment";
    console.error("[api/content/commissions/payment] POST failed", msg);
    return apiError("api/content/commissions/payment", msg, { status: 400, fallback: "Failed to record the payment" });
  }
});
