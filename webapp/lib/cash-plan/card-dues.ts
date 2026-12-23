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

/**
 * The payday that splits the lists starting at month `ym`, and the one after it. Next month's
 * list opens with next month's pay, so December's cash has to last until January's payday.
 */
export function listPaydays(ym: string, salaryDay: number): [string, string] {
  return [paydayIn(addMonthsYm(ym, 1), salaryDay), paydayIn(addMonthsYm(ym, 2), salaryDay)];
}

/** Month a new list starts at on `today` (YYYY-MM-DD): the one before the next payday's. */
export function startingYm(today: string, salaryDay: number): string {
  const ym = today.slice(0, 7);
  return paydayIn(ym, salaryDay) > today ? addMonthsYm(ym, -1) : ym;
}

const dueLabel = (ymd: string) =>
  new Date(`${ymd}T00:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short" });

/**
 * Unpaid statements, one per card: the statement due as keyed in on Credit Cards, after cashback,
 * less payments recorded and any balance transfer carrying over.
 */
export function issuedDues(statements: Parameters<typeof latestCardDues>[0]): CardDue[] {
  return latestCardDues(statements)
    .filter(({ amount }) => amount > 0.01)
    .map(({ statement: s, amount }) => ({
      cardKey: `statement:${s.creditCardKey}:${s.statementCloseDate}`,
      label: `${s.cardName} · due ${dueLabel(s.paymentDueDate)}`,
      amount,
      due: s.paymentDueDate,
    }));
}

/**
 * Spend so far on statements that have not closed. The balance carried forward is left out: it
 * is already on the list as the unpaid statement. A balance transfer logged as
 * spend is left out too.
 */
export function estimatedDues(
  openCycles: readonly OpenCycleEstimate[],
  cards: readonly Pick<CreditCard, "id" | "paymentDueDay">[]
): CardDue[] {
  return openCycles.flatMap((c) => {
    const card = cards.find((x) => x.id === c.creditCardKey);
    const bt = c.balanceTransferSpend ?? 0;
    const amount = roundMoney(Math.max(0, c.newSpend + c.interestEstimate - bt));
    if (!card || amount <= 0.01) return [];
    return [
      {
        cardKey: `cycle:${c.creditCardKey}:${c.statementCloseDate}`,
        label: `${c.cardName} · spent so far`,
        amount,
        due: paymentDueDate(c.statementCloseDate, card.paymentDueDay),
      },
    ];
  });
}

