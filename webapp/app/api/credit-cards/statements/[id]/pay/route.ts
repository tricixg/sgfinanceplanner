import { apiError } from "@/lib/api/api-error";
import { NextRequest, NextResponse } from "next/server";
import { requireSessionUser } from "@/lib/auth/require-user";
import {
  PAYMENT_ALREADY_UNDONE,
  recordCardStatementPayment,
  undoCardStatementPayment,
} from "@/lib/credit-cards/card-statements/pay";
import { parseClientRequestId } from "@/lib/api/idempotency";
import { loadCreditCards } from "@/lib/credit-cards/load";
import { createAuthedSupabaseClient } from "@/lib/supabase/authed";
import { isSupabaseAuthConfigured } from "@/lib/supabase/env";
import { withRequestId } from "@/lib/api/with-request-id";

type Params = { params: Promise<{ id: string }> };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Refused because the data moved on (stale page, already undone, older payment). */
function isConflict(msg: string): boolean {
  return (
    msg === PAYMENT_ALREADY_UNDONE ||
    msg.includes("has changed since") ||
    msg.includes("can't be undone automatically") ||
    msg.startsWith("Can't undo this payment")
  );
}

export const POST = withRequestId(async function POST(req: NextRequest, { params }: Params) {
  if (!isSupabaseAuthConfigured()) {
    return NextResponse.json({ error: "Auth not configured" }, { status: 503 });
  }

  const auth = await requireSessionUser();
  if ("response" in auth) return auth.response;
  const { id } = await params;

  let body: { amount?: number; financialAccountId?: string; clientRequestId?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const { amount, financialAccountId } = body;
  const clientRequestId = parseClientRequestId(body.clientRequestId);
  if (clientRequestId && typeof clientRequestId === "object") {
    return NextResponse.json({ error: clientRequestId.error }, { status: 400 });
  }
  if (
    amount == null ||
    !Number.isFinite(amount) ||
    amount <= 0 ||
    !financialAccountId
  ) {
    return NextResponse.json(
      { error: "amount and financialAccountId required" },
      { status: 400 }
    );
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

    await recordCardStatementPayment(
      supabase,
      auth.user.id,
      card,
      id,
      amount,
      financialAccountId,
      { clientRequestId }
    );

    console.info("[api/credit-cards/statements] POST pay", { id });
    return NextResponse.json({ ok: true });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Payment failed";
    const status =
      msg.startsWith("Insufficient balance") ||
      msg.includes("Payment exceeds outstanding")
        ? 400
        : isConflict(msg)
          ? 409
          : 500;
    console.error("[api/credit-cards/statements] POST pay failed", msg);
    return apiError("api/credit-cards/statements/[id]/pay", msg, { status, fallback: "Payment failed" });
  }
});

export const DELETE = withRequestId(async function DELETE(req: NextRequest, { params }: Params) {
  if (!isSupabaseAuthConfigured()) {
    return NextResponse.json({ error: "Auth not configured" }, { status: 503 });
  }

  const auth = await requireSessionUser();
  if ("response" in auth) return auth.response;
  const { id } = await params;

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

    // The payment the user saw (the statement's linked cash transaction), so a
    // second click can't undo an earlier payment too.
    const paymentTransactionId = req.nextUrl.searchParams.get("paymentTransactionId");
    if (paymentTransactionId && !UUID_RE.test(paymentTransactionId)) {
      return NextResponse.json({ error: "Invalid paymentTransactionId" }, { status: 400 });
    }
    await undoCardStatementPayment(supabase, auth.user.id, card, id, {
      paymentSavingsTransactionId: paymentTransactionId || null,
    });
    console.info("[api/credit-cards/statements] DELETE pay", { id });
    return NextResponse.json({ ok: true });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Undo payment failed";
    console.error("[api/credit-cards/statements] DELETE pay failed", msg);
    return apiError("api/credit-cards/statements/[id]/pay", msg, {
      status: isConflict(msg) ? 409 : 500,
      fallback: "Undo payment failed",
    });
  }
});
