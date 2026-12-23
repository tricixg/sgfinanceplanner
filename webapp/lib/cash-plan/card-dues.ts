import { paymentDueDate } from "@/lib/cards/statement-cycle";
import type { OpenCycleEstimate } from "@/lib/cards/types";
import { roundMoney } from "@/lib/cards/interest-accrual";
import { latestCardDues } from "@/lib/dashboard/still-to-pay";
import { addMonthsYm } from "@/lib/finance/calendar";
import { effectiveCalendarDay } from "@/lib/finance/helpers";
import type { CreditCard } from "@/lib/types";
import type { CardDue } from "./plan";

const paydayIn = (ym: string, salaryDay: number) =>
  `${ym}-${String(effectiveCalendarDay(salaryDay, ym)).padStart(2, "0")}`;

/** The payday that ends month `ym`'s list, and the one after it. */
export function listPaydays(ym: string, salaryDay: number): [string, string] {
  return [paydayIn(ym, salaryDay), paydayIn(addMonthsYm(ym, 1), salaryDay)];
}

/** Month of the next payday after `today` (YYYY-MM-DD): where a new list starts. */
export function nextPaydayYm(today: string, salaryDay: number): string {
  const ym = today.slice(0, 7);
  return paydayIn(ym, salaryDay) > today ? ym : addMonthsYm(ym, 1);
}

const dueLabel = (ymd: string) =>
  new Date(`${ymd}T00:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short" });

/**
 * Unpaid statements, one per card: the statement due as keyed in on Credit Cards, after cashback,
 * less payments recorded. A balance transfer carrying over is kept apart in `bt`.
 */
export function issuedDues(statements: Parameters<typeof latestCardDues>[0]): CardDue[] {
  return latestCardDues(statements)
    .filter(({ statement: s }) => s.outstandingBalance > 0.01)
    .map(({ statement: s, amount }) => ({
      card: s.creditCardKey,
      bt: s.balanceTransferPortion,
      cardKey: `statement:${s.creditCardKey}:${s.statementCloseDate}`,
      label: `${s.cardName} · due ${dueLabel(s.paymentDueDate)}`,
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
    const bt = c.balanceTransferSpend ?? 0;
    const amount = roundMoney(Math.max(0, c.newSpend + c.interestEstimate - bt));
    if (!card || amount + bt <= 0.01) return [];
    return [
      {
        card: c.creditCardKey,
        bt,
        cardKey: `cycle:${c.creditCardKey}:${c.statementCloseDate}`,
        label: `${c.cardName} · spent so far`,
        amount,
        due: paymentDueDate(c.statementCloseDate, card.paymentDueDay),
      },
    ];
  });
}

