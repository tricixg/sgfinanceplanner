import { apiError } from "@/lib/api/api-error";
import { NextResponse } from "next/server";
import { requireSessionUser } from "@/lib/auth/require-user";
import { loadCardCaps } from "@/lib/credit-cards/reward-caps-load";
import { createAuthedSupabaseClient } from "@/lib/supabase/authed";
import { isSupabaseAuthConfigured } from "@/lib/supabase/env";
import { sgtTodayYmd } from "@/lib/time/sgt";
import { withRequestId } from "@/lib/api/with-request-id";

/** Spend against each card's bonus reward cap in its current cycle. */
export const GET = withRequestId(async function GET() {
  if (!isSupabaseAuthConfigured()) {
    return NextResponse.json({ configured: false, cards: [] });
  }

  const auth = await requireSessionUser();
  if ("response" in auth) return auth.response;

  try {
    const supabase = await createAuthedSupabaseClient();
    const cards = await loadCardCaps(supabase, auth.user.id, sgtTodayYmd());
    return NextResponse.json({ configured: true, cards });
  } catch (e) {
    console.error("[api/credit-cards/reward-caps] GET failed", e instanceof Error ? e.message : e);
    return apiError("api/credit-cards/reward-caps", e, { fallback: "Failed to load reward caps" });
  }
});
