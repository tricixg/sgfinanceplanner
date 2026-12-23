/** Pure logic for the log-expense Edge Function. No Deno or npm imports, so vitest can load it. */

export type CardAccount = { id: string; name: string };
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

/** ILIKE pattern for notes starting with the merchant; findRemembered does the exact check. */
export function merchantPattern(merchant: string): string {
  return `${merchant.replace(/[\\%_]/g, "\\$&")}%`;
}

/**
 * The first (newest) categorised expense for this merchant. Its note must be the
 * merchant, optionally followed by the "(card)" that unmatched cards add.
 */
export function findRemembered(merchant: string, newestFirst: PastExpense[]): PastExpense | null {
  const key = merchant.toLowerCase();
  return (
    newestFirst.find((e) => {
      const note = e.note.trim().toLowerCase();
      if (!e.category.trim() || !note.startsWith(key)) return false;
      return /^( \(.*\))?$/.test(note.slice(key.length));
    }) ?? null
  );
}

/** Singapore wall clock (UTC+8, no DST). */
export function sgtDateTime(now: Date): { date: string; time: string } {
  const iso = new Date(now.getTime() + 8 * 3600_000).toISOString();
  return { date: iso.slice(0, 10), time: iso.slice(11, 19) };
}

/** Arguments for expense_create_with_ledger (073), or null if the amount isn't usable. */
export function buildExpenseRpcArgs(
  body: Record<string, unknown>,
  userId: string,
  accounts: CardAccount[],
  past: PastExpense[],
  now: Date
) {
  const amount = parseSgdAmount(body.amount);
  if (amount === null) return null;

  const walletCard = text(body.card);
  const card = matchCard(walletCard, accounts);
  const merchant = merchantOf(body);
  const remembered = findRemembered(merchant, past);
  // Blank is what the app treats as uncategorized.
  const category = remembered?.category ?? "";
  // Keep an unmatched card's name visible.
  const note = card || !walletCard ? merchant : `${merchant} (${walletCard})`;
  const { date, time } = sgtDateTime(now);

  return {
    p_user_id: userId,
    p_expense: {
      amount,
      category,
      budget_line_id: remembered?.budget_line_id ?? null,
      spent_at: date,
      spent_time: time,
      note,
      financial_account_id: card?.id ?? null,
      entry_source: "apple_pay",
    },
    // Same card ledger row as planExpenseLedger in lib/expenses/ledger-sync.ts.
    p_ledger: card
      ? {
          type: "budget",
          row: {
            financial_account_id: card.id,
            ledger: card.name,
            category,
            subcategory: "",
            currency: "SGD",
            amount,
            recorder: "",
            spent_at: date,
            spent_time: time,
            tag: "",
            note,
            transaction_type: "expense",
          },
        }
      : null,
  };
}
