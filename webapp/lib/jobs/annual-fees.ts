import type { SupabaseClient } from "@supabase/supabase-js";
import {
  dueReminder,
  type FeeCard,
  type FeeCycle,
  type FeeReminderKind,
} from "@/lib/cards/annual-fee";
import { parseYmd } from "@/lib/cards/statement-cycle";
import { loadFeeCardsByUser } from "@/lib/credit-cards/annual-fees";
import { fetchAllRows } from "@/lib/supabase/fetch-all";
import { sendTelegramText, type SendResult } from "@/lib/telegram/send";

export type FeeReminder = { card: FeeCard; kind: FeeReminderKind; cycle: FeeCycle };

const COLUMN = { heads_up: "heads_up_sent_at", check: "check_sent_at" } as const;

function fmtDate(ymd: string): string {
  return parseYmd(ymd).toLocaleDateString("en-SG", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** One message covering every reminder the user has today. */
export function reminderText(reminders: FeeReminder[]): string {
  const parts = reminders.map(({ card, kind, cycle }) => {
    const about = card.estimated ? "around " : "";
    const fee = `S$${(card.annualFee ?? 0).toFixed(2)}`;
    const lines =
      kind === "check"
        ? [
            `${card.name}: check your latest statement`,
            `Its ${fee} annual fee was due ${about}${fmtDate(cycle.dueOn)}. If it was charged, ask for a waiver.`,
          ]
        : [`${card.name}: annual fee due ${about}${fmtDate(cycle.dueOn)}`, `Fee: ${fee}`];
    if (card.waiverNote) lines.push(card.waiverNote);
    return lines.join("\n");
  });
  return [
    "💳 Annual fee reminder",
    ...parts,
    "Record the result in the app under Credit Cards → Annual fees.",
  ].join("\n\n");
}

/**
 * Marks a reminder as sent before sending it, so two runs at once can't both send it.
 * Returns how to take the mark back if sending fails, or null when another run has it.
 */
async function claim(
  supabase: SupabaseClient,
  userId: string,
  r: FeeReminder
): Promise<(() => Promise<void>) | null> {
  const column = COLUMN[r.kind];
  const before =
    (r.kind === "check" ? r.cycle.record?.checkSentAt : r.cycle.record?.headsUpSentAt) ?? null;
  const row = { user_id: userId, credit_card_id: r.card.id, cycle_no: r.cycle.cycleNo };

  const { error: insertErr } = await supabase
    .from("card_annual_fees")
    .upsert(row, { onConflict: "credit_card_id,cycle_no", ignoreDuplicates: true });
  if (insertErr) throw new Error(insertErr.message);

  const mark = new Date().toISOString();
  // `status is null`: the user may have recorded the result since the rows were read.
  const update = supabase
    .from("card_annual_fees")
    .update({ [column]: mark })
    .eq("user_id", userId)
    .eq("credit_card_id", r.card.id)
    .eq("cycle_no", r.cycle.cycleNo)
    .is("status", null);
  const { data, error } = await (before === null
    ? update.is(column, null)
    : update.eq(column, before)
  ).select("id");
  if (error) throw new Error(error.message);
  if (!data?.length) return null;

  return async () => {
    const { error: undoErr } = await supabase
      .from("card_annual_fees")
      .update({ [column]: before })
      .eq("user_id", userId)
      .eq("credit_card_id", r.card.id)
      .eq("cycle_no", r.cycle.cycleNo);
    if (undoErr) throw new Error(undoErr.message);
  };
}

export type AnnualFeeSummary = {
  /** Users with a reminder due today and a linked Telegram account. */
  usersDue: number;
  remindersSent: number;
  /** Users who have blocked the bot. */
  blockedUsers: number;
  failedUsers: number;
};

async function remindUser(
  supabase: SupabaseClient,
  userId: string,
  chatId: number,
  due: FeeReminder[],
  send: (chatId: number, text: string) => Promise<SendResult>
): Promise<{ result: SendResult; sent: number }> {
  const claimed: FeeReminder[] = [];
  const undo: (() => Promise<void>)[] = [];
  let result: SendResult = "failed";
  try {
    for (const r of due) {
      const release = await claim(supabase, userId, r);
      if (!release) continue;
      claimed.push(r);
      undo.push(release);
    }
    result = claimed.length > 0 ? await send(chatId, reminderText(claimed)) : "sent";
  } finally {
    // Not delivered: put the marks back, so tomorrow's run tries again.
    if (result !== "sent") for (const release of undo) await release();
  }
  return { result, sent: result === "sent" ? claimed.length : 0 };
}

/** Sends every annual fee reminder due on `today`. One user's failure never stops the rest. */
export async function runAnnualFeeReminders(
  supabase: SupabaseClient,
  today: string,
  send: (chatId: number, text: string) => Promise<SendResult> = sendTelegramText
): Promise<AnnualFeeSummary> {
  const [cardsByUser, links] = await Promise.all([
    loadFeeCardsByUser(supabase, null),
    fetchAllRows<{ user_id: unknown; telegram_chat_id: unknown }>((from, to) =>
      supabase
        .from("telegram_links")
        .select("user_id, telegram_chat_id")
        .order("user_id")
        .range(from, to)
    ),
  ]);
  const summary: AnnualFeeSummary = { usersDue: 0, remindersSent: 0, blockedUsers: 0, failedUsers: 0 };
  for (const link of links) {
    const userId = String(link.user_id);
    const due = (cardsByUser.get(userId) ?? []).flatMap((card) => {
      const r = dueReminder(card, today);
      return r ? [{ card, ...r }] : [];
    });
    if (due.length === 0) continue;
    summary.usersDue += 1;
    try {
      const { result, sent } = await remindUser(supabase, userId, Number(link.telegram_chat_id), due, send);
      summary.remindersSent += sent;
      if (result === "blocked") summary.blockedUsers += 1;
      if (result === "failed") summary.failedUsers += 1;
    } catch (e) {
      summary.failedUsers += 1;
      console.error("[cron/annual-fees] user failed", e instanceof Error ? e.message : e);
    }
  }
  return summary;
}
