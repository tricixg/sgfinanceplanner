import { apiError } from "@/lib/api/api-error";
import { NextResponse } from "next/server";
import { requireSessionUser } from "@/lib/auth/require-user";
import { loadFeeCardsByUser } from "@/lib/credit-cards/annual-fees";
import { createAuthedSupabaseClient } from "@/lib/supabase/authed";
import { isSupabaseAuthConfigured } from "@/lib/supabase/env";
import { getLinkByUserId } from "@/lib/telegram/links";
import { withRequestId } from "@/lib/api/with-request-id";

/** Each card's annual fee settings and yearly results, and whether reminders can be sent. */
export const GET = withRequestId(async function GET() {
  if (!isSupabaseAuthConfigured()) {
    return NextResponse.json({ configured: false, cards: [], telegramLinked: false });
  }
  const auth = await requireSessionUser();
  if ("response" in auth) return auth.response;
  const { user } = auth;

  try {
    const supabase = await createAuthedSupabaseClient();
    const [byUser, link] = await Promise.all([
      loadFeeCardsByUser(supabase, user.id),
      getLinkByUserId(supabase, user.id),
    ]);
    const cards = byUser.get(user.id) ?? [];
    console.info("[api/credit-cards/annual-fees] GET", { userId: user.id, cards: cards.length });
    return NextResponse.json({ configured: true, cards, telegramLinked: link !== null });
  } catch (e) {
    console.error("[api/credit-cards/annual-fees] GET failed", e instanceof Error ? e.message : e);
    return apiError("api/credit-cards/annual-fees", e, { fallback: "Failed to load annual fees" });
  }
});
