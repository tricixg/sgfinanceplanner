import type { CardStatementComputed } from "@/lib/cards/types";
import { roundMoney } from "@/lib/cards/interest-accrual";

export type CardUpcomingItem = {
  key: string;
  name: string;
  kind: "card";
  due: string;
  amount: number;
};

type StatementForDue = Pick<
  CardStatementComputed,
  | "id"
  | "creditCardKey"
  | "cardName"
  | "statementCloseDate"
  | "paymentDueDate"
  | "outstandingBalance"
  | "balanceTransferPortion"
>;

/** What each card's latest statement still needs, net of any balance transfer carrying over. */
export function latestCardDues(
  statements: StatementForDue[]
): { statement: StatementForDue; amount: number }[] {
  const latestByCard = new Map<string, StatementForDue>();
  for (const s of statements) {
    const prev = latestByCard.get(s.creditCardKey);
    if (!prev || s.statementCloseDate > prev.statementCloseDate) {
      latestByCard.set(s.creditCardKey, s);
    }
  }
  return [...latestByCard.values()]
    .map((s) => ({
      statement: s,
      amount: roundMoney(Math.max(0, s.outstandingBalance - s.balanceTransferPortion)),
    }));
}

/**
 * Card amounts still to pay this month: one item per card (its latest statement), net of
 * the balance-transfer portion that keeps carrying over, and only if the statement is due
 * this month (YYYY-MM of `today`) or already overdue.
 */
export function cardUpcomingItems(
  statements: StatementForDue[],
  today: string
): CardUpcomingItem[] {
  const ym = today.slice(0, 7);
  return latestCardDues(statements)
    .filter(({ amount }) => amount > 0.01)
    .filter(({ statement: s }) => s.paymentDueDate.slice(0, 7) === ym || s.paymentDueDate < today)
    .map(({ statement: s, amount }) => ({
      key: `card:${s.id}`,
      name: s.cardName,
      kind: "card",
      due: s.paymentDueDate,
      amount,
    }));
}
