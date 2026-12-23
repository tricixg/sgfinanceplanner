import type { SupabaseClient } from "@supabase/supabase-js";
import { roundMoney } from "@/lib/cards/interest-accrual";
import { weekStartOf } from "@/lib/content/commission";
import { addDeposit, isRealDate } from "@/lib/content/load";
import type { CommissionLogInput, CommissionPaymentInput, CommissionWeekInput } from "@/lib/content/types";
import { deleteTransactionWithLedger } from "@/lib/transactions/actions";
import { undoWrite } from "@/lib/supabase/check-write";

type Row = Record<string, unknown>;

function saveError(message: string): Error {
  return new Error(message.includes("content_commissions_week_unique") ? "That week is already logged" : message);
}

async function loadWeek(supabase: SupabaseClient, userId: string, id: string): Promise<Row> {
  const { data, error } = await supabase
    .from("content_commissions")
    .select("*")
    .eq("id", id)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new Error("Not found");
  return data;
}

/** Save a week, or edit one when `id` is given, and return its id. Any day of the week can be sent. */
export async function saveCommissionWeek(
  supabase: SupabaseClient,
  userId: string,
  id: string | null,
  input: CommissionWeekInput
): Promise<string> {
  const before = id ? await loadWeek(supabase, userId, id) : null;
  const weekDay = input.weekStart ?? (before ? String(before.week_start).slice(0, 10) : undefined);
  if (!isRealDate(weekDay)) throw new Error("Pick the week this commission is for");
  const amount = roundMoney(Number(input.amount ?? before?.amount));
  if (!(amount > 0)) throw new Error("Enter a commission amount above 0");
  // The linked deposit would no longer match.
  if (before?.savings_transaction_id && amount !== Number(before.amount)) {
    throw new Error("Undo this week's payment first");
  }

  const row = {
    week_start: weekStartOf(weekDay),
    amount,
    note: String(input.note ?? before?.note ?? ""),
  };
  const { data, error } = id
    ? await supabase.from("content_commissions").update(row).eq("id", id).eq("user_id", userId).select("id").single()
    : await supabase.from("content_commissions").insert({ ...row, user_id: userId }).select("id").single();
  if (error) throw saveError(error.message);
  const savedId = String(data.id);
  console.info("[content] commission week saved", { userId, id: savedId, week: row.week_start });
  return savedId;
}

export async function deleteCommissionWeek(
  supabase: SupabaseClient,
  userId: string,
  id: string
): Promise<void> {
  const week = await loadWeek(supabase, userId, id);
  if (week.savings_transaction_id) throw new Error("Undo this week's payment first");
  const { error } = await supabase.from("content_commissions").delete().eq("id", id).eq("user_id", userId);
  if (error) throw new Error(error.message);
  console.info("[content] commission week deleted", { userId, id });
}

/** Mark weeks paid, adding one deposit for them. */
export async function payCommissionWeeks(
  supabase: SupabaseClient,
  userId: string,
  input: CommissionPaymentInput
): Promise<void> {
  const weekIds = [...new Set(Array.isArray(input.weekIds) ? input.weekIds.map(String) : [])];
  if (!weekIds.length) throw new Error("Pick at least one week this payment covers");
  const { data: weeks, error } = await supabase
    .from("content_commissions")
    .select("id, week_start, received_on, savings_transaction_id")
    .eq("user_id", userId)
    .in("id", weekIds);
  if (error) throw new Error(error.message);
  if ((weeks ?? []).length !== weekIds.length) throw new Error("Week not found");
  if (weeks!.some((w) => w.savings_transaction_id)) throw new Error("One of these weeks already has a deposit");

  const starts = weeks!.map((w) => String(w.week_start).slice(0, 10)).sort();
  const deposit = await addDeposit(
    supabase,
    userId,
    input,
    `Shopee commission · week of ${starts.join(", ")}`
  );

  // `savings_transaction_id is null` guards against a second payment racing this one.
  const { data: updated, error: linkErr } = await supabase
    .from("content_commissions")
    .update({
      received_on: deposit.receivedOn,
      savings_transaction_id: deposit.transactionId,
      created_deposit: true,
    })
    .eq("user_id", userId)
    .in("id", weekIds)
    .is("savings_transaction_id", null)
    .select("id");
  if (linkErr || (updated ?? []).length !== weekIds.length) {
    // Put every week back as it was, then remove the deposit.
    for (const w of weeks!) {
      await undoWrite(
        "content",
        supabase
          .from("content_commissions")
          .update({ received_on: w.received_on, savings_transaction_id: null, created_deposit: false })
          .eq("id", w.id)
          .eq("savings_transaction_id", deposit.transactionId),
        { weekId: w.id }
      );
    }
    await deleteTransactionWithLedger(supabase, userId, "savings", deposit.transactionId).catch((e) =>
      console.error("[content] commission deposit rollback failed", e)
    );
    throw new Error(linkErr?.message ?? "One of these weeks already has a deposit");
  }
  console.info("[content] commission paid", { userId, weeks: weekIds.length });
}

/**
 * Put a week back to not paid, with any other weeks the same deposit covers. The deposit
 * is removed only if it was added here.
 */
export async function undoCommissionPayment(
  supabase: SupabaseClient,
  userId: string,
  id: string
): Promise<void> {
  const week = await loadWeek(supabase, userId, id);
  const txId = week.savings_transaction_id ? String(week.savings_transaction_id) : null;
  let ids = [id];
  if (txId) {
    const { data, error } = await supabase
      .from("content_commissions")
      .select("id")
      .eq("user_id", userId)
      .eq("savings_transaction_id", txId);
    if (error) throw new Error(error.message);
    ids = (data ?? []).map((w) => String(w.id));
    if (week.created_deposit) await deleteTransactionWithLedger(supabase, userId, "savings", txId);
  }
  const { error } = await supabase
    .from("content_commissions")
    .update({ received_on: null, savings_transaction_id: null, created_deposit: false })
    .eq("user_id", userId)
    .in("id", ids);
  if (error) throw new Error(error.message);
  console.info("[content] commission payment undone", { userId, weeks: ids.length });
}

/** Log a new week and, when it is already paid, add its deposit. Saves both or neither. */
export async function logCommissionWeek(
  supabase: SupabaseClient,
  userId: string,
  { deposit, ...week }: CommissionLogInput
): Promise<void> {
  const id = await saveCommissionWeek(supabase, userId, null, week);
  if (!deposit) return;
  try {
    await payCommissionWeeks(supabase, userId, {
      weekIds: [id],
      receivedOn: deposit.receivedOn,
      amount: Number(week.amount),
      accountId: deposit.accountId,
      incomeCategoryId: deposit.incomeCategoryId,
    });
  } catch (e) {
    await deleteCommissionWeek(supabase, userId, id).catch((err) =>
      console.error("[content] commission week rollback failed", err)
    );
    throw e;
  }
}
