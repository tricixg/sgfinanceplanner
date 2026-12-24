import type { SupabaseClient } from "@supabase/supabase-js";
import { cardsWithCaps, computeCardCaps, type CapSpend, type CardCapStatus } from "@/lib/cards/reward-caps";
import { loadCreditCards } from "@/lib/credit-cards/load";
import { toCreditCard } from "@/lib/credit-cards/mappers";
import { asksPaymentChannel, effectivePaymentChannel } from "@/lib/expenses/payment-channel";
import { normalizeCreditCard } from "@/lib/finance/card-rewards";
import { isBtPrincipalExpense } from "@/lib/other-loans/types";
import { mapExpense } from "@/lib/savings/db-mappers";
import { fetchAllRows } from "@/lib/supabase/fetch-all";

/** Reward cap progress for the user's visible cards that have a cap in the catalog. */
export async function loadCardCaps(
  supabase: SupabaseClient,
  userId: string,
  today: string
): Promise<CardCapStatus[]> {
  const cards = (await loadCreditCards(supabase, userId))
    .filter((c) => !c.hidden)
    .map((c) => ({
      id: c.id,
      name: c.name,
      // Same name fallback as the Cards page for cards not linked to the catalog.
      catalogId: normalizeCreditCard(toCreditCard(c)).catalogId ?? null,
      statementDay: c.statementDay,
      financialAccountId: c.financialAccountId,
    }));

  const capped = cardsWithCaps(cards, today);
  const accountIds = capped.flatMap((c) => c.card.financialAccountId ?? []);
  if (accountIds.length === 0) return computeCardCaps(cards, [], today);

  const from = capped.map((c) => c.cycleStart).sort()[0];
  const to = capped.map((c) => c.cycleEnd).sort().at(-1)!;

  const [expenses, ledgerRows] = await Promise.all([
    fetchAllRows<Record<string, unknown>>((a, b) =>
      supabase
        .from("expenses")
        .select("*")
        .eq("user_id", userId)
        .in("financial_account_id", accountIds)
        .gte("spent_at", from)
        .lte("spent_at", to)
        .order("spent_at", { ascending: false })
        .order("id")
        .range(a, b)
    ),
    // Imported card spend with no expense: counts toward a minimum spend only.
    fetchAllRows<Record<string, unknown>>((a, b) =>
      supabase
        .from("budget_transactions")
        .select("id, amount, spent_at, financial_account_id, note, category")
        .eq("user_id", userId)
        .in("financial_account_id", accountIds)
        .is("expense_id", null)
        .neq("transaction_type", "income")
        .gte("spent_at", from)
        .lte("spent_at", to)
        .order("spent_at", { ascending: false })
        .order("id")
        .range(a, b)
    ),
  ]);

  const spends: CapSpend[] = [
    ...expenses
      .map((row) => mapExpense(row))
      .filter((e) => !isBtPrincipalExpense(e))
      .map((e) => ({
        id: e.id,
        financialAccountId: e.financialAccountId!,
        amount: e.amount,
        spentAt: e.spentAt.slice(0, 10),
        note: e.note,
        category: e.category,
        channel: effectivePaymentChannel(e),
        taggable: asksPaymentChannel(e.autoCategory),
      })),
    ...ledgerRows.map((r) => ({
      id: String(r.id),
      financialAccountId: String(r.financial_account_id),
      amount: Number(r.amount ?? 0),
      spentAt: String(r.spent_at).slice(0, 10),
      note: String(r.note ?? ""),
      category: String(r.category ?? ""),
      channel: null,
      taggable: false,
    })),
  ];
  return computeCardCaps(cards, spends, today);
}
