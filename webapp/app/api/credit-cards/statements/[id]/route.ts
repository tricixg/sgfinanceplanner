import { apiError } from "@/lib/api/api-error";
import { NextRequest, NextResponse } from "next/server";
import { requireSessionUser } from "@/lib/auth/require-user";
import { updateStatementFields } from "@/lib/credit-cards/card-statements/load";
import { loadCreditCards } from "@/lib/credit-cards/load";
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
  const { id } = await params;

  let body: {
    actualAmount?: number;
    minimumDue?: number | null;
    amountIncludesPriorBalance?: boolean;
    cashbackAmount?: number | null;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const hasActual = body.actualAmount != null;
  const hasMinDue = body.minimumDue !== undefined;
  const hasIncludesPrior = typeof body.amountIncludesPriorBalance === "boolean";
  const hasCashback = body.cashbackAmount !== undefined;
  if (!hasActual && !hasMinDue && !hasIncludesPrior && !hasCashback) {
    return NextResponse.json(
      {
        error:
          "actualAmount, minimumDue, amountIncludesPriorBalance and/or cashbackAmount required",
      },
      { status: 400 }
    );
  }

  if (
    hasCashback &&
    body.cashbackAmount !== null &&
    (typeof body.cashbackAmount !== "number" ||
      !Number.isFinite(body.cashbackAmount) ||
      body.cashbackAmount < 0)
  ) {
    return NextResponse.json({ error: "Invalid cashbackAmount" }, { status: 400 });
  }

  if (
    hasActual &&
    (!Number.isFinite(body.actualAmount) || (body.actualAmount ?? 0) < 0)
  ) {
    return NextResponse.json({ error: "Invalid actualAmount" }, { status: 400 });
  }

  try {
    const supabase = await createAuthedSupabaseClient();
    const { data: stmtRow, error: stmtErr } = await supabase
      .from("card_statements")
      .select("credit_card_id")
      .eq("id", id)
      .eq("user_id", auth.user.id)
      .maybeSingle();

    if (stmtErr) throw new Error(stmtErr.message);
    if (!stmtRow) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }

    const cards = await loadCreditCards(supabase, auth.user.id);
    const card = cards.find((c) => c.id === stmtRow.credit_card_id);
    if (!card) {
      return NextResponse.json({ error: "Card not found" }, { status: 404 });
    }

    const statement = await updateStatementFields(supabase, auth.user.id, id, {
      ...(hasActual ? { actualAmount: body.actualAmount } : {}),
      ...(hasMinDue ? { minimumDue: body.minimumDue ?? null } : {}),
      ...(hasIncludesPrior
        ? { amountIncludesPriorBalance: body.amountIncludesPriorBalance }
        : {}),
      ...(hasCashback ? { cashbackAmount: body.cashbackAmount ?? null } : {}),
    }, card);

    console.info("[api/credit-cards/statements] PATCH", {
      id,
      actualAmount: body.actualAmount,
      minimumDue: body.minimumDue,
      amountIncludesPriorBalance: body.amountIncludesPriorBalance,
      cashbackChanged: hasCashback,
    });
    return NextResponse.json({ statement });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Failed to update statement";
    console.error("[api/credit-cards/statements] PATCH failed", msg);
    return apiError("api/credit-cards/statements/[id]", msg, { fallback: "Failed to update statement" });
  }
});
