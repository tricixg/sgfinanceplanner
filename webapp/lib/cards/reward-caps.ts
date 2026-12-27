import {
  getCatalogEntry,
  type CardCapProgram,
  type RewardCapBucket,
} from "@/lib/cards/sg-card-catalog";
import {
  addDaysYmd,
  clampDayInMonth,
  cycleBoundsFromClose,
  isDateInRange,
  parseYmd,
  statementCloseForSpend,
} from "@/lib/cards/statement-cycle";
import type { PaymentChannel } from "@/lib/expenses/payment-channel";

export type CapCard = {
  id: string;
  name: string;
  catalogId: string | null;
  statementDay: number;
  financialAccountId: string | null;
  /** The statement cycle containing today, from recorded statements; worked out from
   * statementDay when omitted. */
  statementCycle?: { cycleStart: string; cycleEnd: string };
};

export type CapSpend = {
  id: string;
  financialAccountId: string;
  amount: number;
  spentAt: string;
  note: string;
  category: string;
  /** Null = the user hasn't said how it was paid. */
  channel: PaymentChannel | null;
  /** False when no channel is asked for: ledger rows without an expense, insurance, loans etc. */
  taggable: boolean;
};

export type CapBucketStatus = {
  id: string;
  label: string;
  spent: number;
  cap: number;
  remaining: number;
  /** Cashback earned so far and at the cap; null for miles cards. */
  cashback: { earned: number; max: number } | null;
};

export type CardCapStatus = {
  creditCardId: string;
  cardName: string;
  cycle: CardCapProgram["cycle"];
  cycleStart: string;
  cycleEnd: string;
  /** Includes today, so 1 on the last day. */
  daysLeft: number;
  minSpend: { spent: number; required: number; remaining: number; met: boolean } | null;
  buckets: CapBucketStatus[];
  untagged: { id: string; amount: number; spentAt: string; note: string; category: string }[];
  untaggedTotal: number;
};

const round2 = (n: number): number => Math.round(n * 100) / 100;

/**
 * The cap cycle that contains `today`. Unlike `openCycleBounds`, the statement
 * day itself is still in the cycle it closes, because spend that day counts there.
 */
export function capCycleBounds(
  cycle: CardCapProgram["cycle"],
  statementDay: number,
  today: string
): { cycleStart: string; cycleEnd: string } {
  if (cycle === "statement") {
    return cycleBoundsFromClose(statementCloseForSpend(today, statementDay), statementDay);
  }
  const d = parseYmd(today);
  return {
    cycleStart: `${today.slice(0, 7)}-01`,
    cycleEnd: clampDayInMonth(d.getUTCFullYear(), d.getUTCMonth(), 31),
  };
}

function daysLeft(today: string, cycleEnd: string): number {
  return Math.round((parseYmd(addDaysYmd(cycleEnd, 1)).getTime() - parseYmd(today).getTime()) / 86_400_000);
}

function bucketStatus(bucket: RewardCapBucket, spends: CapSpend[]): CapBucketStatus {
  const spent = round2(
    spends
      .filter((s) => s.channel !== null && bucket.channels.includes(s.channel))
      .reduce((sum, s) => sum + s.amount, 0)
  );
  const cap = bucket.spendCap;
  const pct = bucket.cashbackPct;
  return {
    id: bucket.id,
    label: bucket.label,
    spent,
    cap,
    remaining: round2(Math.max(0, cap - spent)),
    cashback:
      pct === undefined
        ? null
        : { earned: round2((Math.min(spent, cap) * pct) / 100), max: round2((cap * pct) / 100) },
  };
}

/** Cards with a cap in the catalog, with the cycle each is in today. */
export function cardsWithCaps(cards: CapCard[], today: string) {
  return cards.flatMap((card) => {
    const program = card.catalogId ? getCatalogEntry(card.catalogId)?.caps : undefined;
    return program
      ? [{ card, program, ...((program.cycle === "statement" && card.statementCycle) ||
            capCycleBounds(program.cycle, card.statementDay, today)) }]
      : [];
  });
}

export function computeCardCaps(
  cards: CapCard[],
  spends: CapSpend[],
  today: string
): CardCapStatus[] {
  return cardsWithCaps(cards, today).map(({ card, program, cycleStart, cycleEnd }) => {
    const inCycle = spends.filter(
      (s) =>
        s.financialAccountId === card.financialAccountId &&
        isDateInRange(s.spentAt, cycleStart, cycleEnd)
    );
    // All spend counts toward the minimum, including spend before it was met.
    const total = round2(inCycle.reduce((sum, s) => sum + s.amount, 0));
    const untagged = inCycle.filter((s) => s.taggable && s.channel === null);
    return {
      creditCardId: card.id,
      cardName: card.name,
      cycle: program.cycle,
      cycleStart,
      cycleEnd,
      daysLeft: daysLeft(today, cycleEnd),
      minSpend:
        program.minSpend === undefined
          ? null
          : {
              spent: total,
              required: program.minSpend,
              remaining: round2(Math.max(0, program.minSpend - total)),
              met: total >= program.minSpend,
            },
      buckets: program.buckets.map((b) => bucketStatus(b, inCycle)),
      untagged: untagged.map(({ id, amount, spentAt, note, category }) => ({
        id,
        amount,
        spentAt,
        note,
        category,
      })),
      untaggedTotal: round2(untagged.reduce((sum, s) => sum + s.amount, 0)),
    };
  });
}
