import type { SupabaseClient } from "@supabase/supabase-js";
import { isExpenseBudgetType, mapDbBudgetLine } from "@/lib/expenses/budget-match";
import { updateExpenseWithLedger } from "@/lib/expenses/expense-write";
import { planExpenseLedger } from "@/lib/expenses/ledger-sync";
import { mapExpense } from "@/lib/savings/db-mappers";
import { callLedgerRpc } from "@/lib/supabase/rpc";
import {
  packId,
  REVIEW_HEADING,
  reviewButtons,
  tapData,
  tapText,
  unpackId,
  type InlineButton,
  type TapExpense,
} from "@/supabase/functions/log-expense/message";
import { loadPayFromAccountsForExpense } from "@/lib/telegram/accounts";
import { assertTelegramWriteScope } from "@/lib/telegram/auth-guard";
import { expenseCategoryRows, loadMonthBudgetSummary } from "@/lib/telegram/budget";
import { fmtMoney, truncateLabel } from "@/lib/telegram/format";

const CATEGORIES_PER_PAGE = 8;

export type TapView = { text: string; buttons: InlineButton[][] };
type Row = Record<string, unknown>;

function toTap(row: Row): TapExpense {
  return {
    id: String(row.id),
    amount: Number(row.amount),
    note: String(row.note ?? ""),
    category: String(row.category ?? ""),
    spent_at: String(row.spent_at),
    spent_time: row.spent_time ? String(row.spent_time) : null,
    wallet_card: row.wallet_card ? String(row.wallet_card) : null,
  };
}

async function loadRow(supabase: SupabaseClient, userId: string, id: string): Promise<Row | null> {
  const { data, error } = await supabase
    .from("expenses")
    .select("*")
    .eq("id", id)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data;
}

async function accountName(supabase: SupabaseClient, userId: string, row: Row): Promise<string | null> {
  if (!row.financial_account_id) return null;
  const { data } = await supabase
    .from("financial_accounts")
    .select("name")
    .eq("id", String(row.financial_account_id))
    .eq("user_id", userId)
    .maybeSingle();
  return data ? String(data.name) : null;
}

/**
 * Handles one button press on an Apple Pay message and returns what the
 * message should now show. Everything needed is in the callback data, so
 * several messages can be open at once and old ones keep working.
 */
export async function handleTapAction(
  supabase: SupabaseClient,
  userId: string,
  chatId: number,
  data: string
): Promise<TapView> {
  await assertTelegramWriteScope(supabase, chatId, userId);

  const [, action, packed, arg] = data.split(":");
  const expenseId = unpackId(packed ?? "");
  let row = expenseId ? await loadRow(supabase, userId, expenseId) : null;
  if (!expenseId || !row) return { text: "This expense no longer exists.", buttons: [] };

  const show = async (heading: string, buttons: InlineButton[][]): Promise<TapView> => ({
    text: tapText(toTap(row!), await accountName(supabase, userId, row!), heading),
    buttons,
  });
  const review = () => show(REVIEW_HEADING, reviewButtons(toTap(row!)));
  const back: InlineButton[] = [{ text: "Back", callback_data: tapData("view", expenseId) }];

  const categoryPicker = async (page: number): Promise<TapView> => {
    const summary = await loadMonthBudgetSummary(supabase, userId, String(row!.spent_at).slice(0, 7));
    const cats = expenseCategoryRows(summary);
    if (cats.length === 0) {
      return show("No budget categories yet. Add them under Budget in the app.", [back]);
    }
    const last = Math.ceil(cats.length / CATEGORIES_PER_PAGE) - 1;
    const p = Math.min(Math.max(0, page), last);
    const buttons = cats
      .slice(p * CATEGORIES_PER_PAGE, (p + 1) * CATEGORIES_PER_PAGE)
      .map((c) => [
        {
          text: truncateLabel(`${c.category} — ${fmtMoney(c.remaining)} left`, 40),
          callback_data: tapData("cat", expenseId, packId(c.budgetLineId)),
        },
      ]);
    const nav: InlineButton[] = [];
    if (p > 0) nav.push({ text: "◀ Prev", callback_data: tapData("cats", expenseId, p - 1) });
    if (p < last) nav.push({ text: "Next ▶", callback_data: tapData("cats", expenseId, p + 1) });
    return show("Pick a category:", [...buttons, ...(nav.length ? [nav] : []), back]);
  };

  const done = () =>
    show("✓ Confirmed", [[{ text: "Edit", callback_data: tapData("view", expenseId) }]]);

  switch (action) {
    case "ok":
      return row.category ? done() : categoryPicker(0);

    case "cats":
      return categoryPicker(Number(arg) || 0);

    case "cat": {
      const lineId = unpackId(arg ?? "");
      const { data: lineRow, error: lineError } = await supabase
        .from("budget_lines")
        .select("*")
        .eq("id", lineId ?? "00000000-0000-0000-0000-000000000000")
        .eq("user_id", userId)
        .maybeSingle();
      if (lineError) throw new Error(lineError.message);
      const line = lineRow ? mapDbBudgetLine(lineRow) : null;
      if (!line || !isExpenseBudgetType(line.lineType)) return categoryPicker(0);

      // Updates the linked card ledger row's category too.
      const updated = await updateExpenseWithLedger(supabase, userId, expenseId, {
        category: line.category,
        budget_line_id: line.id,
      });
      row = updated ? await loadRow(supabase, userId, expenseId) : null;
      if (!row) return { text: "This expense no longer exists.", buttons: [] };
      return done();
    }

    case "cards": {
      const accounts = await loadPayFromAccountsForExpense(supabase, userId);
      const cards = accounts.filter((a) => a.accountType === "credit_card");
      const cash = accounts.filter((a) => a.accountType !== "credit_card");
      return show("Which card did you use?", [
        ...[...cards, ...cash].map((a) => [
          {
            text: truncateLabel(a.accountType === "credit_card" ? a.name : `${a.name} (cash)`, 40),
            callback_data: tapData("card", expenseId, packId(a.id)),
          },
        ]),
        back,
      ]);
    }

    case "card": {
      const accountId = unpackId(arg ?? "");
      if (!accountId) return review();
      const expense = mapExpense(row as Parameters<typeof mapExpense>[0]);
      const ledger = await planExpenseLedger(supabase, userId, {
        ...expense,
        financialAccountId: accountId,
      });
      row = await callLedgerRpc<Row>(
        supabase,
        "expense_change_account_with_ledger",
        {
          p_user_id: userId,
          p_expense_id: expenseId,
          p_financial_account_id: accountId,
          p_ledger: ledger,
        },
        "090_expense_change_account.sql"
      );
      return review();
    }

    default:
      return review();
  }
}
