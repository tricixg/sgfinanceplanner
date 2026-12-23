/**
 * POST from the iPhone Wallet automation: { amount, merchant, card, name }.
 * Setup: documentation/12-apple-pay-logging.md.
 *
 * Deployed with verify_jwt off; the x-ingest-key header is the only auth. Its
 * hash in apple_pay_keys (089) says whose expense the tap becomes.
 *
 * Optional secret TELEGRAM_BOT_TOKEN: users who linked the Telegram bot get a
 * message to confirm each tap. The web app's bot handles its buttons.
 */
import { createClient } from "npm:@supabase/supabase-js@2";
import {
  type InlineButton,
  repeatText,
  REVIEW_HEADING,
  reviewButtons,
  type TapExpense,
  tapText,
} from "./message.ts";
import {
  buildExpenseRpcArgs,
  chooseAccount,
  exactPattern,
  hashIngestKey,
  merchantOf,
  REPEAT_WINDOW_MS,
  tapRequestIds,
  walletCardOf,
} from "./tap.ts";

const db = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
);

/** Best effort: the expense is already saved, so nothing here may fail the request. */
async function notifyTelegram(userId: string, text: string, buttons?: InlineButton[][]) {
  const token = Deno.env.get("TELEGRAM_BOT_TOKEN");
  if (!token) return;
  try {
    const { data: link, error } = await db
      .from("telegram_links")
      .select("telegram_chat_id")
      .eq("user_id", userId)
      .gt("telegram_chat_id", 0) // group ids are negative; never post spending to a group
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!link) return;
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: link.telegram_chat_id,
        text,
        ...(buttons && { reply_markup: { inline_keyboard: buttons } }),
      }),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) throw new Error(`Telegram ${res.status}: ${await res.text()}`);
  } catch (e) {
    // fetch errors can include the URL, which holds the bot token.
    const msg = e instanceof Error ? e.message : String(e);
    console.error("[log-expense] telegram", msg.replaceAll(token, "***"));
  }
}

async function repeated(userId: string, expense: TapExpense) {
  console.info("[log-expense] repeated tap skipped", expense.id);
  await notifyTelegram(userId, repeatText(expense));
  return new Response("Already saved", { status: 200 });
}

Deno.serve(async (req) => {
  const key = req.headers.get("x-ingest-key")?.trim();
  if (req.method !== "POST" || !key) return new Response("Unauthorized", { status: 401 });

  // Stamps last_used_at and returns the owner in one query; no row means an unknown key.
  const { data: owner, error: keyError } = await db
    .from("apple_pay_keys")
    .update({ last_used_at: new Date().toISOString() })
    .eq("key_hash", await hashIngestKey(key))
    .select("user_id")
    .maybeSingle();
  if (keyError) {
    console.error("[log-expense] key lookup", keyError.message);
    return new Response("Could not check key", { status: 500 });
  }
  if (!owner) return new Response("Unauthorized", { status: 401 });
  const userId: string = owner.user_id;

  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object") return new Response("Bad JSON", { status: 400 });

  const now = new Date();
  const walletCard = walletCardOf(body);
  const requestIds = await tapRequestIds(body, now);
  const [accounts, past, lastCard, repeat] = await Promise.all([
    db
      .from("financial_accounts")
      .select("id, name, account_type, savings_account_id")
      .eq("user_id", userId),
    db
      .from("expenses")
      .select("note, category, budget_line_id")
      .eq("user_id", userId)
      .is("auto_category", null)
      .neq("category", "")
      .ilike("note", exactPattern(merchantOf(body)))
      .order("spent_at", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(50),
    db
      .from("expenses")
      .select("financial_account_id")
      .eq("user_id", userId)
      .eq("wallet_card", walletCard)
      .not("financial_account_id", "is", null)
      .order("created_at", { ascending: false })
      .limit(1),
    db
      .from("expenses")
      .select("id, amount, note, category, spent_at, spent_time, wallet_card")
      .eq("user_id", userId)
      .in("client_request_id", requestIds)
      .gte("created_at", new Date(now.getTime() - REPEAT_WINDOW_MS).toISOString())
      .limit(1),
  ]);
  // A failed lookup shouldn't lose the tap: save it without a card or category.
  for (const { error } of [accounts, past, lastCard, repeat]) {
    if (error) console.error("[log-expense] lookup", error.message);
  }

  if (repeat.data?.[0]) return repeated(userId, repeat.data[0]);

  let account = chooseAccount(
    walletCard,
    accounts.data ?? [],
    walletCard ? (lastCard.data?.[0]?.financial_account_id ?? null) : null,
  );
  const args = buildExpenseRpcArgs(body, userId, account, past.data ?? [], now, requestIds[0]);
  if (!args) return new Response("Bad amount (SGD only)", { status: 400 });

  let saved = await db.rpc("expense_create_with_ledger", args);
  // A database error (it has a code) rolled everything back, e.g. a cash account
  // without enough balance. Save the tap without an account instead of losing it.
  if (saved.error?.code && account) {
    console.error("[log-expense] save with account", saved.error.message);
    account = null;
    saved = await db.rpc(
      "expense_create_with_ledger",
      buildExpenseRpcArgs(body, userId, null, past.data ?? [], now, requestIds[0])!,
    );
  }
  if (saved.error) {
    console.error("[log-expense] save", saved.error.message);
    return new Response("Could not save", { status: 500 });
  }

  const expense: TapExpense = saved.data.expense;
  if (saved.data.replayed) return repeated(userId, expense);

  await notifyTelegram(
    userId,
    tapText(expense, account?.name ?? null, REVIEW_HEADING),
    reviewButtons(expense),
  );
  return new Response("Saved", { status: 201 });
});
