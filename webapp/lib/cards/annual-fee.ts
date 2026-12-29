import {
  addDaysYmd,
  addMonthsYmd,
  formatYmd,
  parseYmd,
  statementCloseForSpend,
} from "@/lib/cards/statement-cycle";
import type { CalendarEvent } from "@/lib/finance/calendar";
import { sgtYmdOfStored } from "@/lib/time/sgt";

/**
 * Annual fee dates, worked out from the card's approval date. Fee n falls on the nth
 * anniversary (the first year is free on every card tracked). Dates are YYYY-MM-DD, SGT.
 */

/** The heads-up goes out this long before the fee, about when DBS opens its points waiver. */
export const HEADS_UP_DAYS = 30;
/** Days after the statement closes before asking what it shows. */
export const CHECK_AFTER_CLOSE_DAYS = 2;
/** A fee with no result stops asking this long after its check date (then "not recorded"). */
export const CHECK_WINDOW_DAYS = 45;

export const FEE_OUTCOMES = { waived: "Waived", paid: "Paid", cancelled: "Card cancelled" } as const;
export type FeeOutcome = keyof typeof FEE_OUTCOMES;

export const WAIVER_METHODS = {
  request: "Asked the bank",
  points: "Used points",
  spend: "Met the spend",
  other: "Other",
} as const;
export type WaiverMethod = keyof typeof WAIVER_METHODS;

export type FeeRecord = {
  cycleNo: number;
  status: FeeOutcome | null;
  amount: number | null;
  waiverMethod: WaiverMethod | null;
  note: string;
  headsUpSentAt: string | null;
  checkSentAt: string | null;
};

export type FeeCard = {
  id: string;
  name: string;
  hidden: boolean;
  statementDay: number;
  /** Yearly fee incl. GST. Null = not set up; 0 = no fee. */
  annualFee: number | null;
  approvedOn: string | null;
  estimated: boolean;
  /** From the card catalog: used to prefill the form. */
  catalogFee: number | null;
  waiverNote: string | null;
  records: FeeRecord[];
};

export type FeeDates = { cycleNo: number; dueOn: string; headsUpOn: string; checkOn: string };

export type FeePhase = "upcoming" | "due_soon" | "check" | "not_recorded" | FeeOutcome;

export type FeeCycle = FeeDates & { phase: FeePhase; record: FeeRecord | null };

export function feeDates(approvedOn: string, statementDay: number, cycleNo: number): FeeDates {
  const dueOn = addMonthsYmd(approvedOn, 12 * cycleNo);
  return {
    cycleNo,
    dueOn,
    headsUpOn: addDaysYmd(dueOn, -HEADS_UP_DAYS),
    checkOn: addDaysYmd(statementCloseForSpend(dueOn, statementDay), CHECK_AFTER_CLOSE_DAYS),
  };
}

/** A card with a fee to track. */
export function tracksFee(
  card: FeeCard
): card is FeeCard & { annualFee: number; approvedOn: string } {
  return card.annualFee != null && card.annualFee > 0 && card.approvedOn != null;
}

function cycleAt(card: FeeCard & { approvedOn: string }, cycleNo: number, today: string): FeeCycle {
  const dates = feeDates(card.approvedOn, card.statementDay, cycleNo);
  const record = card.records.find((r) => r.cycleNo === cycleNo) ?? null;
  let phase: FeePhase;
  if (record?.status) phase = record.status;
  else if (today < dates.headsUpOn) phase = "upcoming";
  else if (today < dates.checkOn) phase = "due_soon";
  else if (today <= addDaysYmd(dates.checkOn, CHECK_WINDOW_DAYS)) phase = "check";
  else phase = "not_recorded";
  return { ...dates, phase, record };
}

/**
 * `current`: the fee to act on next, i.e. the earliest with no result that hasn't gone stale.
 * Null once the card is recorded as cancelled. `past`: earlier fees with a result, plus the
 * latest one before `current` even if nothing was recorded. Newest first.
 */
export function feeCycles(
  card: FeeCard,
  today: string
): { current: FeeCycle | null; past: FeeCycle[] } {
  if (!tracksFee(card)) return { current: null, past: [] };
  const cancelledAt = card.records.find((r) => r.status === "cancelled")?.cycleNo ?? null;
  const past: FeeCycle[] = [];
  let current: FeeCycle | null = null;
  // Ends: results are finite, and some later year is always still upcoming.
  for (let n = 1; ; n += 1) {
    const cycle = cycleAt(card, n, today);
    if (cancelledAt == null && !cycle.record?.status && cycle.phase !== "not_recorded") {
      current = cycle;
      break;
    }
    past.unshift(cycle);
    if (n === cancelledAt) break;
  }
  return { current, past: past.filter((c, i) => i === 0 || c.record?.status) };
}

export type FeeReminderKind = "heads_up" | "check";

/** Sent on or after the day it is scheduled for; a date moved later makes an old send void. */
function sentSince(sentAt: string | null, scheduledOn: string): boolean {
  const on = sentAt ? sgtYmdOfStored(sentAt) : null;
  return on != null && on >= scheduledOn;
}

/** The reminder to send today, if any. A missed one stays due until it is sent or superseded. */
export function dueReminder(
  card: FeeCard,
  today: string
): { kind: FeeReminderKind; cycle: FeeCycle } | null {
  const { current } = feeCycles(card, today);
  if (!current) return null;
  if (current.phase === "check") {
    return sentSince(current.record?.checkSentAt ?? null, current.checkOn)
      ? null
      : { kind: "check", cycle: current };
  }
  if (current.phase === "due_soon") {
    return sentSince(current.record?.headsUpSentAt ?? null, current.headsUpOn)
      ? null
      : { kind: "heads_up", cycle: current };
  }
  return null;
}

/** Annual fees falling in `viewYm`, for the This Month calendar. Waived fees are left out. */
export function annualFeeEvents(cards: FeeCard[], viewYm: string): CalendarEvent[] {
  const events: CalendarEvent[] = [];
  for (const card of cards) {
    if (!tracksFee(card)) continue;
    const cycleNo = Number(viewYm.slice(0, 4)) - Number(card.approvedOn.slice(0, 4));
    if (cycleNo < 1) continue;
    const { dueOn } = feeDates(card.approvedOn, card.statementDay, cycleNo);
    if (!dueOn.startsWith(`${viewYm}-`)) continue;
    const cancelled = card.records.some((r) => r.status === "cancelled" && r.cycleNo <= cycleNo);
    const record = card.records.find((r) => r.cycleNo === cycleNo);
    if (cancelled || record?.status === "waived") continue;
    events.push({
      day: Number(dueOn.slice(8, 10)),
      type: "annual_fee",
      label: `${card.name} — annual fee${card.estimated ? " (estimated date)" : ""}`,
      amount: record?.amount ?? card.annualFee,
    });
  }
  return events;
}

function isYmd(v: unknown): v is string {
  return typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && formatYmd(parseYmd(v)) === v;
}

const MAX_FEE = 100_000;
const isFee = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= MAX_FEE;

export type FeeSettings = { annualFee: number | null; approvedOn: string | null; estimated: boolean };

/** Checks a settings request body. Returns a message for the user when it can't be saved. */
export function parseFeeSettings(body: unknown, today: string): FeeSettings | { error: string } {
  const b = (body ?? {}) as Record<string, unknown>;
  const annualFee = b.annualFee ?? null;
  const approvedOn = b.approvedOn || null;
  if (annualFee !== null && !isFee(annualFee)) return { error: "Enter the fee as an amount of 0 or more" };
  if (approvedOn !== null && (!isYmd(approvedOn) || approvedOn < "1980-01-01")) {
    return { error: "Enter a valid approval date" };
  }
  if (approvedOn !== null && approvedOn > today) return { error: "The approval date can't be in the future" };
  if (annualFee && !approvedOn) {
    return { error: "Enter the approval date; the fee falls on its anniversary" };
  }
  return { annualFee, approvedOn, estimated: b.estimated === true };
}

export type FeeResult = Pick<FeeRecord, "cycleNo" | "status" | "amount" | "waiverMethod" | "note">;

/** Checks a result request body. `status: null` clears the result. */
export function parseFeeResult(body: unknown): FeeResult | { error: string } {
  const b = (body ?? {}) as Record<string, unknown>;
  const { cycleNo } = b;
  if (typeof cycleNo !== "number" || !Number.isInteger(cycleNo) || cycleNo < 1 || cycleNo > 100) {
    return { error: "Unknown fee year" };
  }
  const cleared: FeeResult = { cycleNo, status: null, amount: null, waiverMethod: null, note: "" };
  if (b.status === null) return cleared;
  if (typeof b.status !== "string" || !Object.hasOwn(FEE_OUTCOMES, b.status)) {
    return { error: "Choose waived, paid or card cancelled" };
  }
  const status = b.status as FeeOutcome;
  const note = typeof b.note === "string" ? b.note.trim().slice(0, 500) : "";
  if (status === "paid") {
    if (!isFee(b.amount)) return { error: "Enter the amount paid as 0 or more" };
    return { ...cleared, status, amount: b.amount, note };
  }
  const method = b.waiverMethod;
  const waiverMethod =
    status === "waived" && typeof method === "string" && Object.hasOwn(WAIVER_METHODS, method)
      ? (method as WaiverMethod)
      : null;
  return { ...cleared, status, waiverMethod, note };
}
