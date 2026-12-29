import { apiError } from "@/lib/api/api-error";
import { NextRequest, NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSessionUser } from "@/lib/auth/require-user";
import { parseFeeResult, parseFeeSettings } from "@/lib/cards/annual-fee";
import { saveFeeResult, saveFeeSettings } from "@/lib/credit-cards/annual-fees";
import { createAuthedSupabaseClient } from "@/lib/supabase/authed";
import { isSupabaseAuthConfigured } from "@/lib/supabase/env";
import { sgtTodayYmd } from "@/lib/time/sgt";
import { withRequestId } from "@/lib/api/with-request-id";

type Params = { params: Promise<{ cardId: string }> };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Checks the session, card id and body, then runs `save`; false from it means not the user's card. */
async function handle<T extends object>(
  req: NextRequest,
  { params }: Params,
  parse: (body: unknown) => T | { error: string },
  save: (supabase: SupabaseClient, userId: string, cardId: string, value: T) => Promise<boolean>
) {
  if (!isSupabaseAuthConfigured()) {
    return NextResponse.json({ error: "Auth not configured" }, { status: 503 });
  }
  const auth = await requireSessionUser();
  if ("response" in auth) return auth.response;
  const { cardId } = await params;
  if (!UUID_RE.test(cardId)) return NextResponse.json({ error: "Card not found" }, { status: 404 });

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const value = parse(body);
  if ("error" in value) return NextResponse.json({ error: value.error }, { status: 400 });

  try {
    const supabase = await createAuthedSupabaseClient();
    if (!(await save(supabase, auth.user.id, cardId, value))) {
      return NextResponse.json({ error: "Card not found" }, { status: 404 });
    }
    console.info("[api/credit-cards/annual-fees] saved", { method: req.method, cardId });
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error("[api/credit-cards/annual-fees] save failed", e instanceof Error ? e.message : e);
    return apiError("api/credit-cards/annual-fees/[cardId]", e, { fallback: "Failed to save the annual fee" });
  }
}

/** Fee amount and approval date: `{ annualFee, approvedOn, estimated }`. */
export const PATCH = withRequestId(async function PATCH(req: NextRequest, ctx: Params) {
  return handle(req, ctx, (b) => parseFeeSettings(b, sgtTodayYmd()), saveFeeSettings);
});

/** One year's result: `{ cycleNo, status, amount?, waiverMethod?, note? }`; status null clears it. */
export const PUT = withRequestId(async function PUT(req: NextRequest, ctx: Params) {
  return handle(req, ctx, parseFeeResult, saveFeeResult);
});
