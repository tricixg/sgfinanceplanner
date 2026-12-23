import { apiError } from "@/lib/api/api-error";
import { NextRequest, NextResponse } from "next/server";
import { requireSessionUser } from "@/lib/auth/require-user";
import { deleteCommissionWeek, saveCommissionWeek } from "@/lib/content/commission-load";
import { loadContentBundle } from "@/lib/content/load";
import type { CommissionWeekInput } from "@/lib/content/types";
import { createAuthedSupabaseClient } from "@/lib/supabase/authed";
import { isSupabaseAuthConfigured } from "@/lib/supabase/env";
import { withRequestId } from "@/lib/api/with-request-id";

type Params = { params: Promise<{ id: string }> };

export const PATCH = withRequestId(async function PATCH(req: NextRequest, { params }: Params) {
  if (!isSupabaseAuthConfigured()) {
    return NextResponse.json({ error: "Auth not configured" }, { status: 503 });
  }

  const auth = await requireSessionUser();
  if ("response" in auth) return auth.response;
  const { user } = auth;
  const { id } = await params;

  let body: CommissionWeekInput;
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
    await saveCommissionWeek(supabase, user.id, id, body);
    return NextResponse.json(await loadContentBundle(supabase, user.id));
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Failed to save the week";
    console.error("[api/content/commissions/[id]] PATCH failed", msg);
    return apiError("api/content/commissions/[id]", msg, { status: msg === "Not found" ? 404 : 400, fallback: "Failed to save the week" });
  }
});

export const DELETE = withRequestId(async function DELETE(_req: NextRequest, { params }: Params) {
  if (!isSupabaseAuthConfigured()) {
    return NextResponse.json({ error: "Auth not configured" }, { status: 503 });
  }

  const auth = await requireSessionUser();
  if ("response" in auth) return auth.response;
  const { user } = auth;
  const { id } = await params;

  try {
    const supabase = await createAuthedSupabaseClient();
    await deleteCommissionWeek(supabase, user.id, id);
    return NextResponse.json(await loadContentBundle(supabase, user.id));
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Failed to delete the week";
    console.error("[api/content/commissions/[id]] DELETE failed", msg);
    return apiError("api/content/commissions/[id]", msg, { status: msg === "Not found" ? 404 : 400, fallback: "Failed to delete the week" });
  }
});
