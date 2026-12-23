/** Pure logic for the log-expense Edge Function. No Deno or npm imports, so vitest can load it. */

export type CardAccount = {
  id: string;
  name: string;
  account_type: string;
  savings_account_id: string | null;
};
export type PastExpense = { note: string; category: string; budget_line_id: string | null };

const text = (v: unknown): string => (typeof v === "string" ? v.trim().slice(0, 200) : "");

/** SHA-256 hex, as stored in apple_pay_keys. Must match hashApplePayKey in lib/apple-pay/keys.ts. */
export async function hashIngestKey(key: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * "S$1,234.50", "$12.50", "SGD 12.5" or 12.5 → a positive SGD amount.
 * Null for anything else, including other currencies ("US$5", "¥1200"): the
 * app's amounts are SGD, so saving those unconverted would be wrong.
 */
export function parseSgdAmount(raw: unknown): number | null {
  const s = String(raw ?? "").trim().replace(/^(SGD|S\$|\$)\s*/i, "").replace(/\s*SGD$/i, "");
  if (!/^(\d+|\d{1,3}(,\d{3})+)(\.\d+)?$/.test(s)) return null;
  const value = Math.round(Number(s.replace(/,/g, "")) * 100) / 100;
  return value > 0 ? value : null;
}

const cardKey = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]/g, "");

/** The one card whose name equals, contains or is contained in the Wallet card name; else null. */
export function matchCard(walletCard: string, accounts: CardAccount[]): CardAccount | null {
  const key = cardKey(walletCard);
  if (!key) return null;
  const exact = accounts.filter((a) => cardKey(a.name) === key);
  if (exact.length > 0) return exact.length === 1 ? exact[0] : null;
  const partial = accounts.filter((a) => {
    const k = cardKey(a.name);
    return k !== "" && (k.includes(key) || key.includes(k));
  });
  return partial.length === 1 ? partial[0] : null;
}

export function merchantOf(body: Record<string, unknown>): string {
  return text(body.merchant) || text(body.name) || "Apple Pay";
}

export function walletCardOf(body: Record<string, unknown>): string {
  return text(body.card);
}

/** Case-insensitive ILIKE pattern. PostgREST also reads * as a wildcard, so callers recheck. */
export function exactPattern(value: string): string {
  return value.replace(/[\\%_]/g, "\\$&");
}

/** The first (newest) categorised expense whose note is this merchant. */
export function findRemembered(merchant: string, newestFirst: PastExpense[]): PastExpense | null {
  const key = merchant.toLowerCase();
  return (
    newestFirst.find((e) => e.category.trim() && e.note.trim().toLowerCase() === key) ?? null
  );
}

/** Account last used for this Wallet card (so a correction sticks), else a credit card by name. */
export function chooseAccount(
  walletCard: string,
  accounts: CardAccount[],
  lastAccountId: string | null
): CardAccount | null {
  return (
    accounts.find((a) => a.id === lastAccountId) ??
    matchCard(walletCard, accounts.filter((a) => a.account_type === "credit_card"))
  );
}

/** Singapore wall clock (UTC+8, no DST). */
export function sgtDateTime(now: Date): { date: string; time: string } {
  const iso = new Date(now.getTime() + 8 * 3600_000).toISOString();
  return { date: iso.slice(0, 10), time: iso.slice(11, 19) };
}

// Same ledger entries as planExpenseLedger in lib/expenses/ledger-sync.ts.
function ledgerFor(
  account: CardAccount | null,
  e: { amount: number; category: string; note: string; spent_at: string; spent_time: string }
) {
  if (!account) return null;
  if (account.account_type !== "credit_card") {
    if (!account.savings_account_id) return null;
    return {
      type: "savings",
      account_id: account.savings_account_id,
      occurred_at: `${e.spent_at}T${e.spent_time}+08:00`,
      note: e.note,
    };
  }
  return {
    type: "budget",
    row: {
      financial_account_id: account.id,
      ledger: account.name,
      category: e.category,
      subcategory: "",
      currency: "SGD",
      amount: e.amount,
      recorder: "",
      spent_at: e.spent_at,
      spent_time: e.spent_time,
      tag: "",
      note: e.note,
      transaction_type: "expense",
    },
  };
}

/** The same amount, merchant and Wallet card again within this long is one tap sent twice. */
export const REPEAT_WINDOW_MS = 30_000;

/**
 * client_request_id for this tap, first for the current 30-second slot, then the one before.
 * Saving with the first makes the database refuse a repeat in the same slot; looking up both
 * finds a repeat that crossed into the next one.
 */
export async function tapRequestIds(
  body: Record<string, unknown>,
  now: Date
): Promise<[current: string, previous: string]> {
  const tap = [parseSgdAmount(body.amount), merchantOf(body), walletCardOf(body)];
  const hash = (await hashIngestKey(JSON.stringify(tap).toLowerCase())).slice(0, 32);
  const slot = Math.floor(now.getTime() / REPEAT_WINDOW_MS);
  return [`tap:${slot}:${hash}`, `tap:${slot - 1}:${hash}`];
}

/** Arguments for expense_create_with_ledger (073), or null if the amount isn't usable. */
export function buildExpenseRpcArgs(
  body: Record<string, unknown>,
  userId: string,
  account: CardAccount | null,
  past: PastExpense[],
  now: Date,
  requestId: string | null = null
) {
  const amount = parseSgdAmount(body.amount);
  if (amount === null) return null;

  const note = merchantOf(body);
  const remembered = findRemembered(note, past);
  // Blank is what the app treats as uncategorized.
  const category = remembered?.category ?? "";
  const { date, time } = sgtDateTime(now);
  const expense = { amount, category, note, spent_at: date, spent_time: time };

  return {
    p_user_id: userId,
    p_expense: {
      ...expense,
      budget_line_id: remembered?.budget_line_id ?? null,
      financial_account_id: account?.id ?? null,
      wallet_card: walletCardOf(body) || null,
      entry_source: "apple_pay",
    },
    p_ledger: ledgerFor(account, expense),
    p_client_request_id: requestId,
  };
}
