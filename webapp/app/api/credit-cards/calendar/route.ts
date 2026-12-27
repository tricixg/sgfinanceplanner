import { apiError } from "@/lib/api/api-error";
import { NextResponse } from "next/server";
import { requireSessionUser } from "@/lib/auth/require-user";
import { normalizeCardStatementAmountEntries } from "@/lib/credit-cards/card-statements/calendar-amounts";
import { loadCardStatementAmountEntries } from "@/lib/credit-cards/card-statements/load";
import { loadCreditCards } from "@/lib/credit-cards/load";
import { createAuthedSupabaseClient } from "@/lib/supabase/authed";
import { isSupabaseAuthConfigured } from "@/lib/supabase/env";
import { withRequestId } from "@/lib/api/with-request-id";

/** Lightweight data for This month calendar (no spend index / interest). */
export const GET = withRequestId(async function GET() {
  if (!isSupabaseAuthConfigured()) {
    return NextResponse.json({
      configured: false,
      entries: [],
    });
  }

  const auth = await requireSessionUser();
  if ("response" in auth) return auth.response;

  try {
    const supabase = await createAuthedSupabaseClient();
    const cards = await loadCreditCards(supabase, auth.user.id);

    const rawEntries = await loadCardStatementAmountEntries(supabase, auth.user.id, cards);
    const entries = normalizeCardStatementAmountEntries(rawEntries, cards);

    console.info("[api/credit-cards/calendar] GET", {
      userId: auth.user.id,
      entries: entries.length,
    });

    return NextResponse.json({
      configured: true,
      entries,
      cards: cards.map((c) => ({
        id: c.id,
        cardKey: c.cardKey,
        name: c.name,
        statementDay: c.statementDay,
        paymentDueDay: c.paymentDueDay,
      })),
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Failed to load calendar data";
    console.error("[api/credit-cards/calendar] GET failed", msg);
    return apiError("api/credit-cards/calendar", msg, { fallback: "Failed to load calendar data" });
  }
});
