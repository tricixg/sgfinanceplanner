import { paymentDueDate } from "@/lib/cards/statement-cycle";
import type { OpenCycleEstimate } from "@/lib/cards/types";
import { roundMoney } from "@/lib/cards/interest-accrual";
import { latestCardDues } from "@/lib/dashboard/still-to-pay";
import { addMonthsYm } from "@/lib/finance/calendar";
import { effectiveCalendarDay } from "@/lib/finance/helpers";
import type { CreditCard } from "@/lib/types";
import type { CardDue } from "./plan";

/** The next two paydays after `today` (YYYY-MM-DD). */
export function nextPaydays(today: string, salaryDay: number): [string, string] {
  const on = (ym: string) =>
    `${ym}-${String(effectiveCalendarDay(salaryDay, ym)).padStart(2, "0")}`;
  const ym = today.slice(0, 7);
  const first = on(ym) > today ? ym : addMonthsYm(ym, 1);
  return [on(first), on(addMonthsYm(first, 1))];
}

/** Unpaid statements, one per card. */
export function issuedDues(statements: Parameters<typeof latestCardDues>[0]): CardDue[] {
  return latestCardDues(statements).map(({ statement: s, amount }) => ({
    cardKey: `statement:${s.creditCardKey}`,
    label: s.cardName,
    amount,
    due: s.paymentDueDate,
  }));
}

/**
 * Spend so far on statements that have not closed. The balance carried forward is left out: it
 * is already on the list as the unpaid statement.
 */
export function estimatedDues(
  openCycles: readonly OpenCycleEstimate[],
  cards: readonly Pick<CreditCard, "id" | "paymentDueDay">[]
): CardDue[] {
  return openCycles.flatMap((c) => {
    const card = cards.find((x) => x.id === c.creditCardKey);
    const amount = roundMoney(c.newSpend + c.interestEstimate);
    if (!card || amount <= 0.01) return [];
    return [
      {
        cardKey: `cycle:${c.creditCardKey}`,
        label: `${c.cardName} (so far)`,
        amount,
        due: paymentDueDate(c.statementCloseDate, card.paymentDueDay),
      },
    ];
  });
}

