import type { SupabaseClient } from "@supabase/supabase-js";
import type { DbCreditCard } from "@/lib/credit-cards/mappers";
import { loadCreditCards } from "@/lib/credit-cards/load";
import {
  outstandingBalance,
  openCycleCarriedForward,
  principalAtDue,
  balanceTransferWithinStatement,
  roundMoney,
  statementCarryIn,
} from "@/lib/cards/interest-accrual";
import {
  loadBalanceTransferInterestExclusion,
  type BalanceTransferInterestExclusion,
} from "@/lib/other-loans/interest-free";
import { recomputeInterestForStatement } from "./interest";
import { latestClosedOf } from "./latest";
import {
  canViewOlderStatementBatch,
  currentBatchMonth,
  findStatementForBatchOffset,
} from "./batch-statement";
import {
  addDaysYmd,
  isStatementClosed,
  paymentDueDate,
  statementBatchMonthLabel,
} from "@/lib/cards/statement-cycle";
import {
  buildCardSpendIndex,
  buildCardSpendIndexMap,
  type CardSpendIndex,
} from "@/lib/cards/statement-spend-index";
import { syncCreditCardFinancialAccountsFromRows } from "@/lib/financial-accounts/sync";
import { loadCashbackByStatementIds, setStatementCashback } from "@/lib/credit-cards/cashback";
import { sgtTodayYmd } from "@/lib/time/sgt";
import type {
  CardStatementComputed,
  CardStatementsBundle,
  OpenCycleEstimate,
} from "@/lib/cards/types";
import {
  mapCardStatement,
  toCardStatementRow,
  type DbCardStatement,
} from "./mappers";
import {
  closeInMonth,
  daysWereChanged,
  openCycleFromRows,
  resolveStatements,
  shiftYm,
} from "./timeline";
import type { CreditCard } from "@/lib/types";
import type { CardStatementAmountEntry } from "./calendar-amounts";

const HISTORY_CYCLES = 12;

function cycleSpendTotal(
  spendIndex: CardSpendIndex | null | undefined,
  cycleStart: string,
  cycleEnd: string
): number {
  if (!spendIndex) return 0;
  return spendIndex.sumInRange(cycleStart, cycleEnd);
}

function closingUnpaidForCarry(stmt: DbCardStatement): number {
  if (stmt.paidAt) return 0;
  const principal = principalAtDue({
    carriedForwardIn: statementCarryIn(stmt),
    actualAmount: stmt.actualAmount,
    amountPaid: stmt.amountPaid,
  });
  return roundMoney(principal + stmt.interestAccrued);
}

type NewStatementPayload = {
  user_id: string;
  credit_card_id: string;
  statement_close_date: string;
  cycle_start_date: string;
  cycle_end_date: string;
  payment_due_date: string;
  carried_forward_in: number;
  updated_at: string;
};

export type StatementRowsPlan = {
  /** Every row of the card after the plan is applied, newest close date first. New rows have a
   * placeholder id until they are written. */
  rows: DbCardStatement[];
  inserts: NewStatementPayload[];
  updates: { id: string; patch: Record<string, unknown> }[];
};

/**
 * What a row looks like straight after insert: the column defaults of card_statements
 * (migrations 017, 018, 058). The carry chain below reads these fields of a just-created row,
 * so the plan can be computed without writing it first.
 */
function freshStatementRow(payload: NewStatementPayload): DbCardStatement {
  return mapCardStatement({
    id: `pending:${payload.statement_close_date}`,
    ...payload,
    actual_amount: null,
    tracked_amount: null,
    amount_paid: 0,
    interest_accrued: 0,
    paid_at: null,
    amount_includes_prior_balance: false,
    amount_before_cashback: true,
    statement_amount: null,
    minimum_due: null,
  });
}

/**
 * Decide which of a card's last HISTORY_CYCLES statement rows are missing or stale. Pure: it
 * only reports the writes needed; nothing is read or written here.
 *
 * There is one statement per month. A saved one keeps its close date even if the card's
 * statement day has changed since; missing months and a blank newest statement use the
 * current day (see timeline.ts).
 * Cycles are walked oldest to newest, so each row's start date and carry come from the one
 * before it. `cashbackIds` are the statements with cashback entered.
 */
export function planStatementRows(
  userId: string,
  card: Pick<DbCreditCard, "id" | "statementDay" | "paymentDueDay">,
  existing: DbCardStatement[],
  today: string,
  cashbackIds: ReadonlySet<string> = new Set()
): StatementRowsPlan {
  const inserts: NewStatementPayload[] = [];
  const patches = new Map<string, Record<string, unknown>>();
  const now = new Date().toISOString();
  const addPatch = (id: string, patch: Record<string, unknown>) =>
    patches.set(id, { ...patches.get(id), ...patch, updated_at: now });

  const storedById = new Map(existing.map((r) => [r.id, r]));
  const byMonth = new Map<string, DbCardStatement>();
  for (const row of resolveStatements(existing, card, cashbackIds)) {
    byMonth.set(row.statementCloseDate.slice(0, 7), row);
    const stored = storedById.get(row.id)!;
    if (row.statementCloseDate !== stored.statementCloseDate) {
      // Cycle dates too, so a statement moved to a day that hasn't come yet isn't left stale.
      addPatch(row.id, {
        statement_close_date: row.statementCloseDate,
        cycle_end_date: row.statementCloseDate,
      });
      row.cycleEndDate = row.statementCloseDate;
    }
    if (row.paymentDueDate !== stored.paymentDueDate) {
      addPatch(row.id, { payment_due_date: row.paymentDueDate });
    }
  }

  const closeOf = (ym: string) =>
    byMonth.get(ym)?.statementCloseDate ?? closeInMonth(ym, card.statementDay);
  const thisYm = today.slice(0, 7);
  const lastYm = closeOf(thisYm) <= today ? thisYm : shiftYm(thisYm, -1);
  let priorCarry = 0;

  for (let i = HISTORY_CYCLES - 1; i >= 0; i--) {
    const ym = shiftYm(lastYm, -i);
    const close = closeOf(ym);
    const cycleStart = addDaysYmd(closeOf(shiftYm(ym, -1)), 1);
    const cycleEnd = close;
    let row = byMonth.get(ym);

    if (!row) {
      const payload: NewStatementPayload = {
        user_id: userId,
        credit_card_id: card.id,
        statement_close_date: close,
        cycle_start_date: cycleStart,
        cycle_end_date: cycleEnd,
        payment_due_date: paymentDueDate(close, card.paymentDueDay),
        carried_forward_in: priorCarry,
        updated_at: now,
      };
      inserts.push(payload);
      row = freshStatementRow(payload);
    } else {
      if (row.cycleStartDate !== cycleStart || row.cycleEndDate !== cycleEnd) {
        addPatch(row.id, { cycle_start_date: cycleStart, cycle_end_date: cycleEnd });
        row = { ...row, cycleStartDate: cycleStart, cycleEndDate: cycleEnd };
        console.info("[card-statements] corrected cycle dates", {
          statementId: row.id,
          cycleStart,
          cycleEnd,
        });
      }
      if (row.carriedForwardIn !== priorCarry && !row.paidAt) {
        addPatch(row.id, { carried_forward_in: priorCarry });
        row = { ...row, carriedForwardIn: priorCarry };
      }
    }
    byMonth.set(ym, row);
    priorCarry = today > row.paymentDueDate && !row.paidAt ? closingUnpaidForCarry(row) : 0;
  }

  return {
    rows: [...byMonth.values()].sort((a, b) =>
      b.statementCloseDate.localeCompare(a.statementCloseDate)
    ),
    inserts,
    updates: [...patches].map(([id, patch]) => ({ id, patch })),
  };
}

async function readStatementRows(
  supabase: SupabaseClient,
  userId: string,
  card: Pick<DbCreditCard, "id" | "statementDay" | "paymentDueDay">
): Promise<{ rows: DbCardStatement[]; cashbackIds: Set<string> }> {
  const { data, error } = await supabase
    .from("card_statements")
    .select("*")
    .eq("credit_card_id", card.id)
    .eq("user_id", userId);
  if (error) throw new Error(error.message);
  const rows = (data ?? []).map((r) => mapCardStatement(r));
  // Cashback only matters for choosing between rows, so most cards never need this read.
  const cashback = daysWereChanged(rows, card)
    ? await loadCashbackByStatementIds(supabase, userId, rows.map((r) => r.id))
    : new Map<string, number>();
  return { rows, cashbackIds: new Set(cashback.keys()) };
}

/** The card's recorded statements, one per month, without creating missing ones. */
export async function loadRecordedStatements(
  supabase: SupabaseClient,
  userId: string,
  card: Pick<DbCreditCard, "id" | "statementDay" | "paymentDueDay">
): Promise<DbCardStatement[]> {
  const { rows, cashbackIds } = await readStatementRows(supabase, userId, card);
  return resolveStatements(rows, card, cashbackIds);
}

/** Saved amount and dates of each card's statements, one per month, for the calendar. */
export async function loadCardStatementAmountEntries(
  supabase: SupabaseClient,
  userId: string,
  cards: DbCreditCard[]
): Promise<CardStatementAmountEntry[]> {
  const perCard = await Promise.all(
    cards.map((card) => loadRecordedStatements(supabase, userId, card))
  );
  return perCard.flat().map((row) => ({
    creditCardId: row.creditCardId,
    statementCloseDate: row.statementCloseDate,
    paymentDueDate: row.paymentDueDate,
    actualAmount: row.actualAmount,
  }));
}

/**
 * Record statements that have closed under a card's old statement day before a new day is
 * saved, in case the Cards page hasn't been opened since they closed.
 */
export async function recordStatementsBeforeDayChange(
  supabase: SupabaseClient,
  userId: string,
  incoming: Pick<CreditCard, "id" | "statementDay">[]
): Promise<void> {
  const newDayByKey = new Map(incoming.map((c) => [c.id, c.statementDay ?? 1]));
  const changed = (await loadCreditCards(supabase, userId)).filter((c) => {
    const day = newDayByKey.get(c.cardKey);
    return day !== undefined && day !== c.statementDay;
  });
  await Promise.all(changed.map((c) => ensureStatementRows(supabase, userId, c)));
}

/**
 * A card's statement rows, with any missing/stale ones in the last HISTORY_CYCLES cycles
 * created/corrected first. In the steady state this is a single read and no writes. Missing
 * rows go in as ONE `INSERT … ON CONFLICT DO NOTHING` (unique index card_statements_card_close_uidx),
 * and corrections run in parallel, instead of one awaited write per row. Because the insert
 * ignores duplicates, two requests loading the same new card at once no longer fail on the
 * unique index: if another request created some of the rows first, this one re-reads and
 * re-plans against what is there.
 */
export async function ensureStatementRows(
  supabase: SupabaseClient,
  userId: string,
  card: DbCreditCard
): Promise<DbCardStatement[]> {
  const today = sgtTodayYmd();

  for (let attempt = 0; attempt < 3; attempt++) {
    const { rows: existing, cashbackIds } = await readStatementRows(supabase, userId, card);
    const plan = planStatementRows(userId, card, existing, today, cashbackIds);
    if (plan.inserts.length === 0 && plan.updates.length === 0) return plan.rows;

    const [insertResult, ...updateResults] = await Promise.all([
      plan.inserts.length > 0
        ? supabase
            .from("card_statements")
            .upsert(plan.inserts, {
              onConflict: "credit_card_id,statement_close_date",
              ignoreDuplicates: true,
            })
            .select("*")
        : Promise.resolve({ data: [] as Record<string, unknown>[], error: null }),
      ...plan.updates.map((u) =>
        supabase.from("card_statements").update(u.patch).eq("id", u.id)
      ),
    ]);
    if (insertResult.error) throw new Error(insertResult.error.message);
    for (const r of updateResults) if (r.error) throw new Error(r.error.message);

    const inserted = (insertResult.data ?? []).map((r) => mapCardStatement(r));
    if (inserted.length < plan.inserts.length) {
      // Another request created some of these rows between our read and write. Take the
      // authoritative rows (and their ids) from a fresh read.
      console.info("[card-statements] concurrent row creation; re-reading", {
        cardId: card.id,
        planned: plan.inserts.length,
        inserted: inserted.length,
      });
      continue;
    }

    const insertedByClose = new Map(inserted.map((r) => [r.statementCloseDate, r]));
    return plan.rows.map((r) => insertedByClose.get(r.statementCloseDate) ?? r);
  }
  throw new Error("Couldn't prepare card statements; please retry");
}

function closedStatementsNewestFirst(
  rows: DbCardStatement[],
  today: string
): DbCardStatement[] {
  return rows
    .filter((r) => isStatementClosed(r.statementCloseDate, today))
    .sort((a, b) => b.statementCloseDate.localeCompare(a.statementCloseDate));
}

/** Closed statement at `offset` cycles before the latest (0 = latest closed). */
export function findClosedStatementAtOffset(
  rows: DbCardStatement[],
  today: string,
  offset: number
): DbCardStatement | undefined {
  if (offset < 0) return undefined;
  const closed = closedStatementsNewestFirst(rows, today);
  if (offset < closed.length) return closed[offset];
  return undefined;
}

/** Most recent statement whose billing cycle has ended. */
export function findLatestClosedStatement(
  rows: DbCardStatement[],
  today: string
): DbCardStatement | undefined {
  return findClosedStatementAtOffset(rows, today, 0);
}

/** Balance transfer amounts logged as spend from `from` to `to`, at most `spend`. */
function balanceTransferSpendIn(
  bt: BalanceTransferInterestExclusion,
  from: string,
  to: string,
  spend: number
): number {
  const total = Object.entries(bt.financeChargeByDay).reduce(
    (sum, [day, amount]) => (day >= from && day <= to ? sum + amount : sum),
    0
  );
  return roundMoney(Math.min(Math.max(0, spend), total));
}

function enrichStatement(
  row: DbCardStatement,
  meta: { creditCardKey: string; cardName: string },
  interest: number,
  tracked: number,
  balanceTransfer: BalanceTransferInterestExclusion,
  cashback: number | null
): CardStatementComputed {
  const base = toCardStatementRow(
    { ...row, interestAccrued: interest, trackedAmount: tracked },
    meta
  );
  const today = sgtTodayYmd();
  // A bank-total amount also contains the previous balance, which isn't tracked spend.
  const priorInAmount = base.amountIncludesPriorBalance ? base.carriedForwardIn : 0;
  // The bank amount already has the cashback taken off; add it back so cashback
  // doesn't look like spend that was never recorded.
  const untracked =
    base.actualAmount != null
      ? roundMoney(base.actualAmount - priorInAmount - base.trackedAmount + (cashback ?? 0))
      : null;
  const outstanding = outstandingBalance({
    carriedForwardIn: statementCarryIn(base),
    actualAmount: base.actualAmount,
    interestAccrued: interest,
    amountPaid: base.amountPaid,
  });
  const isClosed = isStatementClosed(base.statementCloseDate, today);
  const btPortion = balanceTransferWithinStatement(base, outstanding, balanceTransfer.principalExclusion);
  const isOverdue =
    today > base.paymentDueDate && outstanding - btPortion > 0.01 && !base.paidAt;

  return {
    ...base,
    cashbackAmount: cashback,
    untrackedAmount: untracked,
    outstandingBalance: outstanding,
    balanceTransferPortion: btPortion,
    balanceTransferSpend: balanceTransferSpendIn(
      balanceTransfer,
      base.cycleStartDate,
      base.cycleEndDate,
      tracked
    ),
    isOverdue,
    isClosed,
  };
}

export async function loadCardStatementsBundle(
  supabase: SupabaseClient,
  userId: string,
  cardsInput: DbCreditCard[],
  cycleOffset = 0
): Promise<CardStatementsBundle> {
  const today = sgtTodayYmd();
  const safeOffset = Math.max(0, Math.min(HISTORY_CYCLES - 1, Math.floor(cycleOffset)));
  const statements: CardStatementComputed[] = [];
  const openCycles: OpenCycleEstimate[] = [];

  let cards = cardsInput;
  if (cards.some((c) => !c.financialAccountId)) {
    await syncCreditCardFinancialAccountsFromRows(supabase, userId, cards);
    cards = await loadCreditCards(supabase, userId);
    console.info("[card-statements] synced financial accounts for cards", {
      userId,
      count: cards.length,
    });
  }

  const rowsByCard = await Promise.all(
    cards.map((card) => ensureStatementRows(supabase, userId, card))
  );

  const batchYm = currentBatchMonth(rowsByCard, today);
  const openByCard = cards.map((card, i) =>
    openCycleFromRows(rowsByCard[i]!, card.statementDay, today)
  );

  // Decide up front which statements this response actually reads, so the spend
  // query only covers those cycles instead of the whole statement history
  // (DATA-004). Each card needs spend for: the open cycle, the latest closed
  // statement and the statement being viewed (cycleOffset). Interest for a
  // statement runs from after its due date to today, i.e. inside that span.
  const selections = cards.map((_, cardIdx) => {
    const rows = rowsByCard[cardIdx]!;
    const { statementClose: openClose } = openByCard[cardIdx]!;
    let latestClosed = findLatestClosedStatement(rows, today);
    if (!latestClosed && rows.length > 0) {
      latestClosed = rows.find((r) => r.statementCloseDate !== openClose) ?? rows[0];
    }
    const viewedClosed = findStatementForBatchOffset(rows, batchYm, safeOffset);
    return { latestClosed, viewedClosed };
  });

  let spendFrom = today;
  cards.forEach((_, cardIdx) => {
    const { cycleStart } = openByCard[cardIdx]!;
    const { latestClosed, viewedClosed } = selections[cardIdx]!;
    for (const day of [
      cycleStart,
      latestClosed?.cycleStartDate,
      viewedClosed?.cycleStartDate,
    ]) {
      if (day && day < spendFrom) spendFrom = day;
    }
  });

  const finIds = cards
    .map((c) => c.financialAccountId)
    .filter((id): id is string => Boolean(id));
  const [spendIndexMap, cashbackByStatement] = await Promise.all([
    finIds.length > 0
      ? buildCardSpendIndexMap(supabase, userId, finIds, spendFrom, today)
      : Promise.resolve(new Map()),
    loadCashbackByStatementIds(
      supabase,
      userId,
      selections.flatMap((s) => (s.viewedClosed ? [s.viewedClosed.id] : []))
    ),
  ]);

  await Promise.all(
    cards.map(async (card, cardIdx) => {
      const finId = card.financialAccountId;
      const { statementClose: openClose, cycleStart, cycleEnd } = openByCard[cardIdx]!;

      const spendIndex = finId ? spendIndexMap.get(finId) ?? null : null;

      const { latestClosed, viewedClosed } = selections[cardIdx]!;
      // The viewed and the latest closed statement are the same row at offset 0; compute
      // (and, if it changed, write) a statement's interest once per load, not once per use.
      const interestByStatement = new Map<string, Promise<number>>();
      const interestFor = (stmt: DbCardStatement) => {
        let p = interestByStatement.get(stmt.id);
        if (!p) {
          p = recomputeInterestForStatement(supabase, userId, card, stmt, spendIndex);
          interestByStatement.set(stmt.id, p);
        }
        return p;
      };
      const balanceTransfer = await loadBalanceTransferInterestExclusion(
        supabase,
        userId,
        card.id,
        today
      );
      if (viewedClosed) {
        const tracked = cycleSpendTotal(
          spendIndex,
          viewedClosed.cycleStartDate,
          viewedClosed.cycleEndDate
        );
        const interest = await interestFor(viewedClosed);
        statements.push(
          enrichStatement(
            viewedClosed,
            { creditCardKey: card.cardKey, cardName: card.name },
            interest,
            tracked,
            balanceTransfer,
            cashbackByStatement.get(viewedClosed.id) ?? null
          )
        );
      }

      let carriedForward = 0;
      let interestEstimate = 0;
      const priorClosed = latestClosed;
      if (priorClosed && !priorClosed.paidAt) {
        const priorInterest = await interestFor(priorClosed);
        // Post-due interest is reported separately so it isn't counted twice
        // (once inside carried forward and again as the interest estimate).
        // Until the bank's real statement total is saved, fall back to this
        // just-closed cycle's own tracked spend so its balance doesn't
        // momentarily vanish from the open-cycle estimate.
        carriedForward = openCycleCarriedForward({
          carriedForwardIn: priorClosed.carriedForwardIn,
          actualAmount: priorClosed.actualAmount,
          amountIncludesPriorBalance: priorClosed.amountIncludesPriorBalance,
          amountPaid: priorClosed.amountPaid,
          trackedSpendInCycle: cycleSpendTotal(
            spendIndex,
            priorClosed.cycleStartDate,
            priorClosed.cycleEndDate
          ),
        });
        interestEstimate = priorInterest;
      }

      const newSpend = cycleSpendTotal(spendIndex, cycleStart, cycleEnd);
      const balanceTransferSpend = balanceTransferSpendIn(
        balanceTransfer,
        cycleStart,
        cycleEnd,
        newSpend
      );

      const daysLeft = Math.max(
        0,
        Math.ceil(
          (new Date(cycleEnd + "T00:00:00Z").getTime() -
            new Date(today + "T00:00:00Z").getTime()) /
            86400000
        )
      );

      openCycles.push({
        creditCardId: card.id,
        creditCardKey: card.cardKey,
        cardName: card.name,
        statementCloseDate: openClose,
        cycleStartDate: cycleStart,
        cycleEndDate: cycleEnd,
        carriedForward,
        newSpend,
        balanceTransferSpend,
        interestEstimate,
        estimatedTotal: roundMoney(
          carriedForward + newSpend + interestEstimate
        ),
        daysLeftInCycle: daysLeft,
      });
    })
  );

  statements.sort((a, b) => a.cardName.localeCompare(b.cardName));
  openCycles.sort((a, b) => a.cardName.localeCompare(b.cardName));

  const closeDates = statements
    .map((s) => s.statementCloseDate)
    .sort((a, b) => a.localeCompare(b));

  const navigation = {
    cycleOffset: safeOffset,
    canGoOlder: canViewOlderStatementBatch(rowsByCard, batchYm, safeOffset),
    canGoNewer: safeOffset > 0,
    batchMonthLabel: statementBatchMonthLabel(shiftYm(batchYm, -safeOffset)),
    oldestCloseDate: closeDates[0] ?? null,
    newestCloseDate: closeDates[closeDates.length - 1] ?? null,
  };

  console.info("[card-statements] loaded bundle", {
    userId,
    statements: statements.length,
    openCycles: openCycles.length,
    cycleOffset: safeOffset,
  });

  return { configured: true, statements, openCycles, navigation };
}

/** Each card's latest closed statement, if it still has an outstanding balance. Older
 * unpaid statements are superseded (the newer statement already includes what carried
 * over), so they are never returned. Used for reimbursement targets and "still to pay". */
export async function loadOutstandingStatements(
  supabase: SupabaseClient,
  userId: string,
  cardsInput: DbCreditCard[]
): Promise<CardStatementComputed[]> {
  const today = sgtTodayYmd();

  let cards = cardsInput;
  if (cards.some((c) => !c.financialAccountId)) {
    await syncCreditCardFinancialAccountsFromRows(supabase, userId, cards);
    cards = await loadCreditCards(supabase, userId);
  }

  const rowsByCard = await Promise.all(
    cards.map((card) => ensureStatementRows(supabase, userId, card))
  );

  // paid_at is only ever set once a statement's outstanding balance hits zero (and
  // cleared again on undo), so a paid statement can never be outstanding — skip the
  // interest recompute/enrich work for it entirely. Most of a card's history (up to
  // HISTORY_CYCLES back) is paid, so this keeps this call fast regardless of history depth.
  // Only a card's latest closed statement can be outstanding: a newer statement's amount
  // already carries any unpaid remainder of earlier ones, so those are superseded.
  const perStatement = cards.flatMap((card, i) => {
    const latest = latestClosedOf(rowsByCard[i] ?? [], today);
    return latest && !latest.paidAt ? [{ card, row: latest }] : [];
  });

  // Only the statements listed above read spend, so bound the query to their
  // cycles rather than the whole statement history (DATA-004).
  let spendFrom = today;
  for (const { row } of perStatement) {
    if (row.cycleStartDate < spendFrom) spendFrom = row.cycleStartDate;
  }
  const finIds = [
    ...new Set(
      perStatement
        .map((p) => p.card.financialAccountId)
        .filter((id): id is string => Boolean(id))
    ),
  ];
  const spendIndexMap =
    finIds.length > 0
      ? await buildCardSpendIndexMap(supabase, userId, finIds, spendFrom, today)
      : new Map();

  const cashbackByStatement = await loadCashbackByStatementIds(
    supabase,
    userId,
    perStatement.map((p) => p.row.id)
  );

  const btByCardId = new Map<string, BalanceTransferInterestExclusion>();
  await Promise.all(
    [...new Set(perStatement.map((p) => p.card.id))].map(async (cardId) => {
      btByCardId.set(
        cardId,
        await loadBalanceTransferInterestExclusion(supabase, userId, cardId, today)
      );
    })
  );

  const enriched = await Promise.all(
    perStatement.map(async ({ card, row }) => {
      const spendIndex = card.financialAccountId
        ? spendIndexMap.get(card.financialAccountId) ?? null
        : null;
      const tracked = cycleSpendTotal(spendIndex, row.cycleStartDate, row.cycleEndDate);
      const interest = await recomputeInterestForStatement(
        supabase,
        userId,
        card,
        row,
        spendIndex
      );
      return enrichStatement(
        row,
        { creditCardKey: card.cardKey, cardName: card.name },
        interest,
        tracked,
        btByCardId.get(card.id)!,
        cashbackByStatement.get(row.id) ?? null
      );
    })
  );

  const outstanding = enriched.filter((s) => s.isClosed && s.outstandingBalance > 0.01);

  outstanding.sort((a, b) =>
    a.cardName === b.cardName
      ? b.statementCloseDate.localeCompare(a.statementCloseDate)
      : a.cardName.localeCompare(b.cardName)
  );

  console.info("[card-statements] loaded outstanding statements", {
    userId,
    count: outstanding.length,
  });

  return outstanding;
}

/**
 * Which amount columns to write for a statement save.
 *
 * Before Dec 2026 (amountBeforeCashback = false) the keyed amount is the amount to pay
 * and goes straight into actual_amount. From Dec 2026 the keyed amount is the statement
 * due before cashback: it is kept in statement_amount and actual_amount becomes
 * statement due minus cashback, recomputed whenever either changes. Pure.
 */
export function statementAmountPatch(
  db: Pick<DbCardStatement, "amountBeforeCashback" | "statementAmount">,
  change: { keyedAmount?: number; cashback: number | null; cashbackChanging: boolean }
): { actual_amount?: number; statement_amount?: number } {
  if (!db.amountBeforeCashback) {
    return change.keyedAmount != null ? { actual_amount: roundMoney(change.keyedAmount) } : {};
  }
  const statementDue = change.keyedAmount ?? db.statementAmount;
  if (statementDue == null || (change.keyedAmount == null && !change.cashbackChanging)) return {};
  const toPay = roundMoney(statementDue - (change.cashback ?? 0));
  if (toPay < 0) throw new Error("Cashback can't be more than the statement amount");
  return { statement_amount: roundMoney(statementDue), actual_amount: toPay };
}

export async function updateStatementFields(
  supabase: SupabaseClient,
  userId: string,
  statementId: string,
  fields: {
    actualAmount?: number;
    minimumDue?: number | null;
    amountIncludesPriorBalance?: boolean;
    /** Cashback credited on this statement; null clears it. Omit to leave unchanged. */
    cashbackAmount?: number | null;
  },
  card: DbCreditCard
): Promise<CardStatementComputed> {
  const { data: row, error } = await supabase
    .from("card_statements")
    .select("*")
    .eq("id", statementId)
    .eq("user_id", userId)
    .maybeSingle();

  if (error) throw new Error(error.message);
  if (!row) throw new Error("Statement not found");

  const db = mapCardStatement(row);
  const patch: Record<string, unknown> = {
    updated_at: new Date().toISOString(),
  };

  if (fields.actualAmount != null) {
    if (!Number.isFinite(fields.actualAmount) || fields.actualAmount < 0) {
      throw new Error("Invalid statement amount");
    }
  }

  if (fields.minimumDue !== undefined) {
    if (
      fields.minimumDue != null &&
      (!Number.isFinite(fields.minimumDue) || fields.minimumDue < 0)
    ) {
      throw new Error("Invalid minimum due");
    }
    patch.minimum_due = fields.minimumDue;
  }

  if (fields.amountIncludesPriorBalance !== undefined) {
    patch.amount_includes_prior_balance = fields.amountIncludesPriorBalance;
  }

  if (
    fields.cashbackAmount != null &&
    (!Number.isFinite(fields.cashbackAmount) || fields.cashbackAmount < 0)
  ) {
    throw new Error("Invalid cashback amount");
  }

  const cashbackChanging = fields.cashbackAmount !== undefined;
  if (db.amountBeforeCashback && cashbackChanging && db.paidAt) {
    // The cashback is part of what was owed on these statements; changing it after
    // payment would leave the statement over- or under-paid.
    throw new Error("Undo the payment before changing this statement's cashback");
  }
  const currentCashback = db.amountBeforeCashback
    ? (await loadCashbackByStatementIds(supabase, userId, [db.id])).get(db.id) ?? null
    : null;
  Object.assign(
    patch,
    statementAmountPatch(db, {
      keyedAmount: fields.actualAmount,
      cashback: cashbackChanging ? fields.cashbackAmount ?? null : currentCashback,
      cashbackChanging,
    })
  );

  let tracked = db.trackedAmount ?? 0;
  if (fields.actualAmount != null && card.financialAccountId) {
    const spendIndex = await buildCardSpendIndex(
      supabase,
      userId,
      card.financialAccountId,
      db.cycleStartDate,
      db.cycleEndDate
    );
    tracked = cycleSpendTotal(spendIndex, db.cycleStartDate, db.cycleEndDate);
    patch.tracked_amount = tracked;
  }

  if (cashbackChanging) {
    await setStatementCashback(supabase, userId, db, fields.cashbackAmount ?? null);
  }

  const { data: updated, error: updErr } = await supabase
    .from("card_statements")
    .update(patch)
    .eq("id", statementId)
    .select("*")
    .single();

  if (updErr) throw new Error(updErr.message);
  const mapped = mapCardStatement(updated);
  const cashback = (await loadCashbackByStatementIds(supabase, userId, [mapped.id])).get(
    mapped.id
  );

  const interest = await recomputeInterestForStatement(
    supabase,
    userId,
    card,
    mapped
  );

  const balanceTransfer = await loadBalanceTransferInterestExclusion(
    supabase,
    userId,
    card.id
  );

  return enrichStatement(
    mapped,
    { creditCardKey: card.cardKey, cardName: card.name },
    interest,
    mapped.trackedAmount ?? tracked,
    balanceTransfer,
    cashback ?? null
  );
}

/** @deprecated Use updateStatementFields */
export async function updateStatementActual(
  supabase: SupabaseClient,
  userId: string,
  statementId: string,
  actualAmount: number,
  card: DbCreditCard
): Promise<CardStatementComputed> {
  return updateStatementFields(supabase, userId, statementId, { actualAmount }, card);
}
