/**
 * The Telegram message for an Apple Pay tap. Sent by the log-expense Edge
 * Function and edited by the bot (lib/telegram/apple-pay.ts), so both build it
 * here. No imports: Deno and Next.js both load this file.
 */

export type TapExpense = {
  id: string;
  amount: number;
  note: string;
  category: string;
  spent_at: string;
  spent_time: string | null;
  wallet_card: string | null;
};

export type InlineButton = { text: string; callback_data: string };

/** Callback data is limited to 64 bytes, so UUIDs go in as 22-character base64url. */
export function packId(uuid: string): string {
  const bytes = uuid.replace(/-/g, "").match(/../g)!.map((h) => parseInt(h, 16));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function unpackId(packed: string): string | null {
  if (!/^[A-Za-z0-9_-]{22}$/.test(packed)) return null;
  const hex = Array.from(atob(packed.replace(/-/g, "+").replace(/_/g, "/")), (c) =>
    c.charCodeAt(0).toString(16).padStart(2, "0")
  ).join("");
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
}

/** tap:<action>:<expense>[:<account, budget line or page>] */
export function tapData(
  action: "view" | "ok" | "cards" | "card" | "cats" | "cat",
  expenseId: string,
  arg?: string | number
): string {
  return `tap:${action}:${packId(expenseId)}${arg === undefined ? "" : `:${arg}`}`;
}

export function tapText(exp: TapExpense, accountName: string | null, heading: string): string {
  const card =
    accountName ?? (exp.wallet_card ? `not matched (Wallet: ${exp.wallet_card})` : "not set");
  return [
    heading,
    "",
    `S$${exp.amount.toFixed(2)} at ${exp.note}`,
    `Card: ${card}`,
    `Category: ${exp.category || "not set"}`,
    `When: ${exp.spent_at}${exp.spent_time ? ` ${exp.spent_time.slice(0, 5)}` : ""}`,
  ].join("\n");
}

export const REVIEW_HEADING = "Apple Pay tap saved. Is this right?";

/** Sent when a tap is skipped as a repeat, so a real second purchase isn't lost silently. */
export function repeatText(exp: TapExpense): string {
  return [
    "Apple Pay sent the same tap twice, so it was saved once.",
    "",
    `S$${exp.amount.toFixed(2)} at ${exp.note}`,
    "If you did pay twice, add the second one by hand.",
  ].join("\n");
}

export function reviewButtons(exp: TapExpense): InlineButton[][] {
  return [
    [
      {
        text: exp.category ? "✓ Correct" : "✓ Correct, pick category",
        callback_data: tapData("ok", exp.id),
      },
    ],
    [
      { text: "Change card", callback_data: tapData("cards", exp.id) },
      ...(exp.category
        ? [{ text: "Change category", callback_data: tapData("cats", exp.id, 0) }]
        : []),
    ],
  ];
}
