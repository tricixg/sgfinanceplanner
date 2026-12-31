import { NextRequest, NextResponse } from "next/server";
import { apiError } from "@/lib/api/api-error";
import { withRequestId } from "@/lib/api/with-request-id";
import { requireSessionUser } from "@/lib/auth/require-user";
import { canMoveToNextMonth, nextBudgetMonth } from "@/lib/expenses/budget-month";
import { mapExpense } from "@/lib/savings/db-mappers";
import { createAuthedSupabaseClient } from "@/lib/supabase/authed";
import { isSupabaseAuthConfigured } from "@/lib/supabase/env";

type Params = { params: Promise<{ id: string }> };

const SCOPE = "api/expenses/[id]/budget-month";

/** Moves an expense to next month's budget, or back. Its date and ledger entry don't change. */
export const PATCH = withRequestId(async function PATCH(req: NextRequest, { params }: Params) {
  if (!isSupabaseAuthConfigured()) {
    return NextResponse.json({ error: "Auth not configured" }, { status: 503 });
  }

  const auth = await requireSessionUser();
  if ("response" in auth) return auth.response;
  const { user } = auth;
  const { id } = await params;

  const body = (await req.json().catch(() => null)) as { nextMonth?: unknown } | null;
  if (typeof body?.nextMonth !== "boolean") {
    return NextResponse.json({ error: "nextMonth must be true or false" }, { status: 400 });
  }

  const supabase = await createAuthedSupabaseClient();
  const { data: row, error } = await supabase
    .from("expenses")
    .select("*")
    .eq("id", id)
    .eq("user_id", user.id)
    .maybeSingle();
  if (error) return apiError(SCOPE, error);
  if (!row) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const expense = mapExpense(row);
  if (body.nextMonth && !canMoveToNextMonth(expense)) {
    return NextResponse.json(
      { error: "Recurring, loan, insurance and tax payments can't be moved to another month" },
      { status: 400 }
    );
  }

  const budgetMonth = body.nextMonth ? nextBudgetMonth(expense.spentAt) : null;
  const { data: updated, error: updateError } = await supabase
    .from("expenses")
    .update({ budget_month: budgetMonth, updated_at: new Date().toISOString() })
    .eq("id", id)
    .eq("user_id", user.id)
    .select("*")
    .maybeSingle();
  if (updateError) return apiError(SCOPE, updateError);
  if (!updated) return NextResponse.json({ error: "Not found" }, { status: 404 });

  console.info("[api/expenses] budget month set", { id, userId: user.id, budgetMonth });
  return NextResponse.json({ item: mapExpense(updated) });
});
