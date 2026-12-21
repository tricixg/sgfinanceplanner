import { apiError } from "@/lib/api/api-error";
import { NextResponse } from "next/server";
import { requireSessionUser } from "@/lib/auth/require-user";
import { loadCashbackRows, summarizeCashback } from "@/lib/credit-cards/cashback";
import { loadCreditCards } from "@/lib/credit-cards/load";
import { createAuthedSupabaseClient } from "@/lib/supabase/authed";
import { isSupabaseAuthConfigured } from "@/lib/supabase/env";
import { sgtTodayYmd } from "@/lib/time/sgt";
import { withRequestId } from "@/lib/api/with-request-id";

/** Cashback earned per card (all time, this year, last 12 months) and per month. */
export const GET = withRequestId(async function GET() {
  if (!isSupabaseAuthConfigured()) {
    return NextResponse.json({ configured: false });
  }

  const auth = await requireSessionUser();
  if ("response" in auth) return auth.response;
  const { user } = auth;

  try {
    const supabase = await createAuthedSupabaseClient();
    const [rows, cards] = await Promise.all([
      loadCashbackRows(supabase, user.id),
      loadCreditCards(supabase, user.id),
    ]);
    const summary = summarizeCashback(
      rows,
      cards.map((c) => ({ id: c.id, name: c.name })),
      sgtTodayYmd()
    );
    console.info("[api/credit-cards/cashback] GET", {
      userId: user.id,
      rows: rows.length,
      cards: summary.cards.length,
    });
    return NextResponse.json({ configured: true, summary });
  } catch (e) {
    console.error("[api/credit-cards/cashback] GET failed", e instanceof Error ? e.message : e);
    return apiError("api/credit-cards/cashback", e, { fallback: "Failed to load cashback" });
  }
});
