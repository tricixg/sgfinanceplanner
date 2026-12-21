import { apiError } from "@/lib/api/api-error";
import { NextRequest, NextResponse } from "next/server";
import { requireSessionUser } from "@/lib/auth/require-user";
import { loadEstimateCategories, setIncomeCategoryTaxable } from "@/lib/tax/estimate-load";
import { createAuthedSupabaseClient } from "@/lib/supabase/authed";
import { isSupabaseAuthConfigured } from "@/lib/supabase/env";
import { withRequestId } from "@/lib/api/with-request-id";

function parseYear(v: unknown): number | null {
  const y = Number(v);
  return Number.isInteger(y) && y >= 2000 && y <= 2100 ? y : null;
}

/** `?year=2026`: income categories with their deposits in that calendar year. */
export const GET = withRequestId(async function GET(req: NextRequest) {
  if (!isSupabaseAuthConfigured()) {
    return NextResponse.json({ configured: false, categories: [] });
  }
  const auth = await requireSessionUser();
  if ("response" in auth) return auth.response;
  const { user } = auth;

  const year = parseYear(new URL(req.url).searchParams.get("year"));
  if (!year) return NextResponse.json({ error: "Pick a year" }, { status: 400 });

  try {
    const supabase = await createAuthedSupabaseClient();
    const categories = await loadEstimateCategories(supabase, user.id, year);
    console.info("[api/tax/estimate] GET", { userId: user.id, year, categories: categories.length });
    return NextResponse.json({ configured: true, year, categories });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Failed to load income";
    console.error("[api/tax/estimate] GET failed", msg);
    return apiError("api/tax/estimate", msg, { fallback: "Failed to load income" });
  }
});

/** `{ categoryId, taxable }`: mark an income category taxable or not. */
export const PATCH = withRequestId(async function PATCH(req: NextRequest) {
  if (!isSupabaseAuthConfigured()) {
    return NextResponse.json({ error: "Auth not configured" }, { status: 503 });
  }
  const auth = await requireSessionUser();
  if ("response" in auth) return auth.response;
  const { user } = auth;

  let body: { categoryId?: unknown; taxable?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  if (typeof body.categoryId !== "string" || typeof body.taxable !== "boolean") {
    return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  }

  try {
    const supabase = await createAuthedSupabaseClient();
    await setIncomeCategoryTaxable(supabase, user.id, body.categoryId, body.taxable);
    return NextResponse.json({ ok: true });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Failed to update";
    console.error("[api/tax/estimate] PATCH failed", msg);
    return apiError("api/tax/estimate", msg, {
      status: msg === "Income category not found" ? 404 : 400,
      fallback: "Failed to update",
    });
  }
});
