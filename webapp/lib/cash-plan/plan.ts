import { addMonthsYm } from "@/lib/finance/calendar";
import { roundMoney } from "@/lib/cards/interest-accrual";

/**
 * The two running lists on This Month Cashflow: what is left of the cash in hand once this
 * month's bills are paid, and what is left of the next pay. Stored in
 * `dashboard_state.data.prefs.cashPlan`.
 *
 * What is left this month carries into next month, which also holds the bills due after payday.
 */
export type CashLine = {
  id: string;
  label: string;
  /** Always positive; `out` says which way it goes. */
  amount: number;
  out: boolean;
  /** Unticked lines stay on the list but are left out of the sums. */
  on: boolean;
  /** Set on lines that come from Credit Cards; name and amount follow the card until edited. */
  cardKey?: string;
  /** The card's own amount, kept next to one typed over it. */
  cardAmount?: number;
  ownLabel?: boolean;
  ownAmount?: boolean;
};

export type LineGroup = "lines" | "bills";

export type CashSheet = {
  /** This month: cash in hand. Next month: expected pay. */
  start: number;
  lines: CashLine[];
  bills: CashLine[];
};

export type CashPlan = {
  /** Month (YYYY-MM) of the first list. */
  ym: string;
  now: CashSheet;
  next: CashSheet;
  /** `cardKey`s of card lines the user removed. */
  hidden: string[];
};

export type SheetKey = "now" | "next";

const GROUPS: readonly LineGroup[] = ["lines", "bills"];

const newId = () => Math.random().toString(36).slice(2, 10);

const money = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? roundMoney(n) : 0;
};

function emptySheet(start = 0): CashSheet {
  return { start, lines: [], bills: [] };
}

export function defaultCashPlan(ym: string, takeHome: number): CashPlan {
  return { ym, now: emptySheet(), next: emptySheet(money(takeHome)), hidden: [] };
}

function normalizeSheet(raw: unknown): CashSheet {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const sheet = emptySheet(Math.max(0, money(r.start)));
  for (const g of GROUPS) {
    if (!Array.isArray(r[g])) continue;
    sheet[g] = (r[g] as unknown[])
      .filter((x): x is Record<string, unknown> => Boolean(x) && typeof x === "object")
      .map((x) => ({
        id: typeof x.id === "string" && x.id ? x.id : newId(),
        label: typeof x.label === "string" ? x.label : "",
        amount: Math.max(0, money(x.amount)),
        out: g === "lines" ? Boolean(x.out) : true,
        on: x.on !== false,
        ...(typeof x.cardKey === "string" ? { cardKey: x.cardKey } : {}),
        ...(x.cardAmount != null ? { cardAmount: money(x.cardAmount) } : {}),
        ...(x.ownLabel === true ? { ownLabel: true } : {}),
        ...(x.ownAmount === true ? { ownAmount: true } : {}),
      }));
  }
  return sheet;
}

/** Validate a stored plan; null when there is none. */
export function normalizeCashPlan(raw: unknown): CashPlan | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.ym !== "string" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(r.ym)) return null;
  return {
    ym: r.ym,
    now: normalizeSheet(r.now),
    next: normalizeSheet(r.next),
    hidden: Array.isArray(r.hidden)
      ? r.hidden.filter((x): x is string => typeof x === "string")
      : [],
  };
}

/** Signed sum of the ticked lines. */
export function sumLines(lines: readonly CashLine[]): number {
  return roundMoney(
    lines.reduce((s, l) => (l.on ? s + (l.out ? -l.amount : l.amount) : s), 0)
  );
}

/** What the ticked lines add, what they take away (positive), and the net of the two. */
export function lineSums(lines: readonly CashLine[]): { in: number; out: number; net: number } {
  return {
    in: sumLines(lines.filter((l) => !l.out)),
    out: Math.abs(sumLines(lines.filter((l) => l.out))),
    net: sumLines(lines),
  };
}

export type SheetTotals = {
  /** Start + lines (+ carried). */
  available: number;
  /** After the bills. */
  left: number;
};

export function sheetTotals(sheet: CashSheet, carried = 0): SheetTotals {
  const available = roundMoney(sheet.start + carried + sumLines(sheet.lines));
  return { available, left: roundMoney(available + sumLines(sheet.bills)) };
}

export function planTotals(plan: CashPlan): Record<SheetKey, SheetTotals> {
  const now = sheetTotals(plan.now);
  return { now, next: sheetTotals(plan.next, now.left) };
}

/** `12.5 interest`, `+50 dinner claim`, `-700`, `phone 80.50`, `$1,234.50 card` → a line. */
export function parseLine(text: string, defaultOut: boolean): CashLine | null {
  const NUM = String.raw`([+\-−–]?)\s*\$?\s*(\d[\d,]*(?:\.\d+)?|\.\d+)`;
  const t = text.trim();
  // Amount first (as in "+12.5 interest"), otherwise amount last ("phone 80.50").
  const first = t.match(new RegExp(String.raw`^${NUM}(?:\s+(.*))?$`));
  const last = first ? null : t.match(new RegExp(String.raw`^(.*?)(?:\s+|(?=[+\-−–]))~?${NUM}$`));
  const [sign, num, label] = first
    ? [first[1], first[2], first[3]]
    : last
      ? [last[2], last[3], last[1]]
      : [];
  if (num == null) return null;
  const amount = money(num.replace(/,/g, ""));
  if (amount <= 0) return null;
  return {
    id: newId(),
    label: (label ?? "").trim(),
    amount,
    out: sign === "+" ? false : sign ? true : defaultOut,
    on: true,
  };
}

export type CardDue = {
  cardKey: string;
  label: string;
  amount: number;
  due: string;
};

/**
 * The plan with its card lines brought up to date with the current card amounts, placed by due date: before
 * payday → this month's bills; after it → next month's (an estimate only if it is due before
 * the following payday).
 * Lines typed by hand are never touched. On a card line, a tick, name or amount the user changed
 * is kept, and a line they removed stays away.
 */
export function withCardBills(
  plan: CashPlan,
  cards: { issued: readonly CardDue[]; estimated: readonly CardDue[] },
  payday: string,
  followingPayday: string
): CashPlan {
  const unticked = new Set<string>();
  const own = new Map<string, CashLine>();
  const strip = (key: SheetKey, sheet: CashSheet): CashSheet => {
    const out = { ...sheet };
    for (const g of GROUPS) {
      for (const l of sheet[g]) {
        if (!l.cardKey) continue;
        if (!l.on) unticked.add(`${key}:${l.cardKey}`);
        if (l.ownLabel || l.ownAmount) own.set(l.cardKey, l);
      }
      out[g] = sheet[g].filter((l) => !l.cardKey);
    }
    return out;
  };
  const now = strip("now", plan.now);
  const next = strip("next", plan.next);
  const toLine = (key: SheetKey, c: CardDue): CashLine => {
    const mine = own.get(c.cardKey);
    return {
      id: c.cardKey,
      label: mine?.ownLabel ? mine.label : c.label,
      amount: mine?.ownAmount ? mine.amount : money(c.amount),
      out: true,
      on: !unticked.has(`${key}:${c.cardKey}`),
      cardKey: c.cardKey,
      cardAmount: money(c.amount),
      ...(mine?.ownLabel ? { ownLabel: true } : {}),
      ...(mine?.ownAmount ? { ownAmount: true } : {}),
    };
  };
  const shown = (c: CardDue) => !plan.hidden.includes(c.cardKey);
  for (const c of cards.issued.filter(shown)) {
    if (c.due < payday) now.bills.push(toLine("now", c));
    else next.bills.push(toLine("next", c));
  }
  for (const c of cards.estimated.filter(shown)) {
    if (c.due < payday) now.bills.push(toLine("now", c));
    else if (c.due < followingPayday) next.bills.push(toLine("next", c));
  }
  return { ...plan, now, next };
}

/**
 * Payday has come: next month's list becomes this month's. Cash is what was left plus the new
 * pay, so the amount left is the same as it was forecast. Card bills already taken off the cash
 * stay as unticked lines, so one whose payment isn't recorded yet is not counted twice. The new
 * next month repeats the pay and the outgoing commitments; its bills start empty.
 */
export function startNextMonth(plan: CashPlan): CashPlan {
  const start = roundMoney(sheetTotals(plan.now).left + plan.next.start);
  const shortfall = Math.max(0, roundMoney(-start));
  return {
    ...plan,
    ym: addMonthsYm(plan.ym, 1),
    now: {
      start: Math.max(0, start),
      lines: [
        ...(shortfall > 0
          ? [{ id: newId(), label: "Short from last month", amount: shortfall, out: true, on: true }]
          : []),
        ...plan.next.lines,
      ],
      bills: [
        ...plan.now.bills.filter((l) => l.cardKey).map((l) => ({ ...l, on: false })),
        ...plan.next.bills,
      ],
    },
    next: {
      ...emptySheet(plan.next.start),
      lines: plan.next.lines.filter((l) => l.out).map((l) => ({ ...l, id: newId(), on: true })),
    },
  };
}
