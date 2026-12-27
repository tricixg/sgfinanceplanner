import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase } from "@/lib/test-utils/fake-supabase";
import type { DbCreditCard } from "@/lib/credit-cards/mappers";
import { projectCardCalendarCyclesForMonth } from "@/lib/finance/calendar-cards";
import { addDaysYmd, cycleBoundsFromClose, paymentDueDate } from "@/lib/cards/statement-cycle";
import { isSupersededStatement } from "./latest";
import { ensureStatementRows, loadRecordedStatements, recordStatementsBeforeDayChange } from "./load";
import { openCycleFromRows } from "./timeline";

const USER = "u1";
const card = (statementDay: number, paymentDueDay = 5) =>
  ({ id: "card1", statementDay, paymentDueDay }) as unknown as DbCreditCard;

function row(close: string, createdAt: string, extra: Record<string, unknown> = {}) {
  const { cycleStart, cycleEnd } = cycleBoundsFromClose(close, Number(close.slice(8)));
  return {
    id: close,
    user_id: USER,
    credit_card_id: "card1",
    statement_close_date: close,
    cycle_start_date: cycleStart,
    cycle_end_date: cycleEnd,
    payment_due_date: paymentDueDate(close, 5),
    carried_forward_in: 0,
    amount_paid: 0,
    interest_accrued: 0,
    created_at: createdAt,
    ...extra,
  };
}

const PAID = { actual_amount: 100, amount_paid: 100, paid_at: "2026-12-01T00:00:00Z" };
const at = (iso: string) => vi.setSystemTime(new Date(`${iso}T04:00:00Z`));
const closes = (rows: { statementCloseDate: string }[], n = 3) =>
  rows.slice(0, n).map((r) => r.statementCloseDate);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.spyOn(console, "info").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("changing a card's statement day", () => {
  const history = (dec: Record<string, unknown> = {}) => [
    row("2026-10-21", "2026-10-21"),
    row("2026-11-21", "2026-11-21", PAID),
    row("2026-12-21", "2026-12-21", dec),
  ];

  it("moves this month's statement when nothing is saved on it, without adding a second", async () => {
    at("2026-12-27");
    const f = createFakeSupabase({ card_statements: history() });
    const rows = await ensureStatementRows(f.client, USER, card(12, 8));
    expect(closes(rows)).toEqual(["2026-12-12", "2026-11-21", "2026-10-21"]);
    expect(rows[0]).toMatchObject({
      id: "2026-12-21",
      cycleStartDate: "2026-11-22",
      cycleEndDate: "2026-12-12",
      paymentDueDate: "2027-01-08",
    });
    expect(rows[1]!.paymentDueDate).toBe("2026-12-05");
    const stored = f.table("card_statements").map((r) => String(r.statement_close_date));
    expect(new Set(stored.map((c) => c.slice(0, 7))).size).toBe(stored.length);
    expect(openCycleFromRows(rows, 12, "2026-12-27")).toMatchObject({
      cycleStart: "2026-12-13",
      cycleEnd: "2027-01-12",
    });
    expect(isSupersededStatement(rows, "2026-12-27", "2026-12-12")).toBe(false);
    // settled: loading again writes nothing
    const before = f.ops.length;
    await ensureStatementRows(f.client, USER, card(12, 8));
    expect(f.ops.slice(before).every((o) => o.kind === "select")).toBe(true);
  });

  it("keeps this month's statement once its amount is saved; the new day starts next month", async () => {
    at("2026-12-27");
    const f = createFakeSupabase({ card_statements: history({ actual_amount: 80 }) });
    const rows = await ensureStatementRows(f.client, USER, card(12));
    expect(closes(rows, 2)).toEqual(["2026-12-21", "2026-11-21"]);
    expect(openCycleFromRows(rows, 12, "2026-12-27")).toMatchObject({
      cycleStart: "2026-12-22",
      cycleEnd: "2027-01-12",
    });
    at("2027-01-12");
    const jan = await ensureStatementRows(f.client, USER, card(12));
    expect(jan[0]).toMatchObject({
      statementCloseDate: "2027-01-12",
      cycleStartDate: "2026-12-22",
      carriedForwardIn: 80,
    });
  });

  it.each([
    [26, 27],
    [27, 26],
    [12, 28],
    [28, 12],
  ])("puts every day in exactly one statement when the day moves from %i to %i", async (from, to) => {
    at("2026-12-29");
    const f = createFakeSupabase({
      card_statements: [
        row(`2026-10-${from}`, "2026-10-28"),
        row(`2026-11-${from}`, "2026-11-28", PAID),
        row(`2026-12-${from}`, "2026-12-28"),
      ],
    });
    const rows = await ensureStatementRows(f.client, USER, card(to));
    const open = openCycleFromRows(rows, to, "2026-12-29");
    // the first cycle after the last saved statement starts the very next day
    expect(rows[0]).toMatchObject({
      statementCloseDate: `2026-12-${to}`,
      cycleStartDate: addDaysYmd(`2026-11-${from}`, 1),
    });
    const starts = [open.cycleStart, ...rows.map((r) => r.cycleStartDate)];
    rows.forEach((r, i) => expect(starts[i]).toBe(addDaysYmd(r.cycleEndDate, 1)));
  });

  it("counts cashback alone as saved", async () => {
    at("2026-12-27");
    const f = createFakeSupabase({
      card_statements: history(),
      card_cashback: [
        { user_id: USER, credit_card_id: "card1", card_statement_id: "2026-12-21", amount: 0 },
      ],
    });
    expect(closes(await ensureStatementRows(f.client, USER, card(12)), 1)).toEqual(["2026-12-21"]);
  });

  it("reopens a blank statement moved to a later day that hasn't come yet", async () => {
    at("2026-12-21");
    const f = createFakeSupabase({ card_statements: history() });
    const rows = await ensureStatementRows(f.client, USER, card(28));
    expect(closes(rows, 2)).toEqual(["2026-12-28", "2026-11-21"]);
    expect(openCycleFromRows(rows, 28, "2026-12-21")).toMatchObject({
      cycleStart: "2026-11-22",
      cycleEnd: "2026-12-28",
    });
    at("2026-12-28");
    const closed = await ensureStatementRows(f.client, USER, card(28));
    expect(closed[0]).toMatchObject({ id: "2026-12-21", cycleStartDate: "2026-11-22" });
  });

  it("moves all statements when a new card's day was entered wrongly", async () => {
    at("2026-12-27");
    const f = createFakeSupabase({
      card_statements: ["2026-10-01", "2026-11-01", "2026-12-01"].map((c) => row(c, "2026-12-26")),
    });
    const rows = await ensureStatementRows(f.client, USER, card(21));
    expect(closes(rows)).toEqual(["2026-12-21", "2026-11-21", "2026-10-21"]);
  });

  it("shows saved statements again on a card that already has two rows a month", async () => {
    at("2026-12-27");
    const f = createFakeSupabase({
      card_statements: [
        ...history({ actual_amount: 80 }),
        ...["2026-10-12", "2026-11-12", "2026-12-12"].map((c) => row(c, "2026-12-26")),
      ],
    });
    const rows = await ensureStatementRows(f.client, USER, card(12));
    expect(closes(rows)).toEqual(["2026-12-21", "2026-11-21", "2026-10-21"]);
    expect(closes(await loadRecordedStatements(f.client, USER, card(12)))).toEqual(closes(rows));
  });

  it("uses the row on the current day when this month's two rows are both blank", async () => {
    at("2026-12-27");
    const f = createFakeSupabase({
      card_statements: [...history(), row("2026-12-12", "2026-12-26")],
    });
    const rows = await ensureStatementRows(f.client, USER, card(12));
    expect(rows[0]).toMatchObject({ id: "2026-12-12", cycleStartDate: "2026-11-22" });
  });

  it("records statements closed under the old day before the new one is saved", async () => {
    at("2026-12-27");
    const f = createFakeSupabase({
      credit_cards: [
        { id: "card1", user_id: USER, card_key: "k1", statement_day: 21, payment_due_day: 5, sort_order: 0 },
      ],
      card_statements: [],
    });
    await recordStatementsBeforeDayChange(f.client, USER, [{ id: "k1", statementDay: 21 }]);
    expect(f.table("card_statements")).toHaveLength(0);
    await recordStatementsBeforeDayChange(f.client, USER, [{ id: "k1", statementDay: 12 }]);
    expect(f.table("card_statements").map((r) => r.statement_close_date)).toContain("2026-12-21");
  });

  it("shows recorded dates on the calendar", () => {
    const cycles = projectCardCalendarCyclesForMonth(
      { creditCardId: "card1", name: "C", statementDay: 12, paymentDueDay: 8 },
      "2026-12",
      new Map([["2026-11-21", 100], ["2026-12-21", 80]]),
      [
        { creditCardId: "card1", statementCloseDate: "2026-11-21", paymentDueDate: "2026-12-05", actualAmount: 100 },
        { creditCardId: "card1", statementCloseDate: "2026-12-21", paymentDueDate: "2027-01-05", actualAmount: 80 },
      ]
    );
    expect(cycles).toEqual([
      { cardName: "C", statementCloseDate: "2026-12-21", paymentDueDate: "2027-01-05", actualAmount: 80 },
      { cardName: "C", statementCloseDate: "2026-11-21", paymentDueDate: "2026-12-05", actualAmount: 100 },
    ]);
  });
});
