/**
 * Buttons on the Apple Pay message, end to end against the migrated test
 * database (table reads/writes go through a small PostgREST-like stub).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  packId, reviewButtons, tapData, tapText, unpackId,
} from "@/supabase/functions/log-expense/message";
import { balanceOf, count, newAccount, one } from "@/supabase/tests/fixtures";
import { createTestDb, createUser, rpcClientAs, type TestDb } from "@/supabase/tests/test-db";

vi.mock("@/lib/telegram/accounts", () => ({ loadPayFromAccountsForExpense: vi.fn() }));
vi.mock("@/lib/telegram/budget", async (original) => ({
  ...(await original<object>()),
  loadMonthBudgetSummary: vi.fn(),
}));
import { loadPayFromAccountsForExpense } from "@/lib/telegram/accounts";
import { handleTapAction } from "@/lib/telegram/apple-pay";
import { loadMonthBudgetSummary } from "@/lib/telegram/budget";

const CHAT = 99;
let db: TestDb;
let user: string;
let visa: string;
let food: string;

/** select/update with .eq filters and one row back — all this feature uses. */
function client(userId: string): SupabaseClient {
  const from = (table: string) => {
    const filters: [string, unknown][] = [];
    let patch: Record<string, unknown> | null = null;
    const run = async () => {
      const cols = Object.keys(patch ?? {});
      const vals: unknown[] = [...Object.values(patch ?? {}), ...filters.map((f) => f[1])];
      const where = filters.map(([c], i) => `${c} = $${cols.length + i + 1}`).join(" and ");
      const sql = patch
        ? `with t as (update ${table} set ${cols.map((c, i) => `${c} = $${i + 1}`).join(", ")} where ${where} returning *) select to_jsonb(t) j from t`
        : `select to_jsonb(t) j from ${table} t where ${where}`;
      const rows = await db.query<{ j: Record<string, unknown> }>(sql, vals);
      return { data: rows[0]?.j ?? null, error: null };
    };
    const q = {
      select: () => q,
      update: (p: Record<string, unknown>) => ((patch = p), q),
      eq: (c: string, v: unknown) => (filters.push([c, v]), q),
      maybeSingle: run,
      single: run,
    };
    return q;
  };
  return { ...rpcClientAs(db, userId), from } as unknown as SupabaseClient;
}

const press = (data: string, as = user, chat = CHAT) => handleTapAction(client(as), as, chat, data);
const newTap = async (extra: { category?: string; account?: string } = {}) =>
  (
    await one<{ id: string }>(
      db,
      `insert into expenses (user_id, amount, category, note, spent_at, spent_time, entry_source, wallet_card, financial_account_id)
       values ($1, 12.5, $2, 'Jollibee', '2026-12-23', '11:28:15', 'apple_pay', 'Amex', $3) returning id`,
      [user, extra.category ?? "", extra.account ?? null]
    )
  ).id;
const expense = (id: string) =>
  one<Record<string, unknown>>(db, "select * from expenses where id = $1", [id]);
const buttons = (view: { buttons: { text: string; callback_data: string }[][] }) => view.buttons.flat();

beforeAll(async () => {
  db = await createTestDb();
  user = await createUser(db);
  await db.query(
    "insert into telegram_links (user_id, telegram_user_id, telegram_chat_id) values ($1, 1, $2)", [user, CHAT]
  );
  visa = (
    await one<{ id: string }>(
      db, "insert into financial_accounts (user_id, name, account_type) values ($1, 'Visa', 'credit_card') returning id", [user]
    )
  ).id;
  food = (
    await one<{ id: string }>(
      db, "insert into budget_lines (user_id, category, line_type) values ($1, 'Food', 'spend') returning id", [user]
    )
  ).id;
}, 120_000);
afterAll(async () => {
  await db?.close();
});
beforeEach(() => {
  vi.mocked(loadMonthBudgetSummary).mockResolvedValue({
    categories: Array.from({ length: 10 }, (_, i) => ({
      budgetLineId: i === 0 ? food : crypto.randomUUID(),
      category: i === 0 ? "Food" : `Cat ${i}`,
      remaining: 100,
    })),
    zeroAllocated: [],
  } as never);
});

describe("message", () => {
  const id = "3f2b8c1e-0a4d-4e6f-9b7a-ffeeddccbbaa";
  it("packs ids so two fit in Telegram's 64 bytes", () => {
    expect(unpackId(packId(id))).toBe(id);
    expect(unpackId("nope")).toBeNull();
    expect(tapData("card", id, packId(id)).length).toBeLessThanOrEqual(64);
  });
  it("shows an unmatched card and a missing category", () => {
    const exp = { id, amount: 5, note: "Kopi", category: "", spent_at: "2026-12-23", spent_time: "09:05:00", wallet_card: "Amex" };
    expect(tapText(exp, null, "Hi")).toBe(
      "Hi\n\nS$5.00 at Kopi\nCard: not matched (Wallet: Amex)\nCategory: not set\nWhen: 2026-12-23 09:05"
    );
    expect(reviewButtons(exp).flat().map((b) => b.text)).toEqual(["✓ Correct, pick category", "Change card"]);
  });
});

describe("handleTapAction", () => {
  it("Correct with no category asks for one, then saves the pick", async () => {
    const id = await newTap();
    const picker = await press(tapData("ok", id));
    expect(picker.text).toMatch(/^Pick a category/);
    expect(buttons(picker).map((b) => b.text)).toContain("Next ▶");
    const pick = buttons(picker).find((b) => b.text.startsWith("Food"))!;
    const done = await press(pick.callback_data);
    expect(done.text).toMatch(/^✓ Confirmed[\s\S]*Category: Food/);
    expect(await expense(id)).toMatchObject({ category: "Food", budget_line_id: food });
  });

  it("a category picked after the card reaches the card ledger row too", async () => {
    const id = await newTap();
    await press(tapData("card", id, packId(visa)));
    await press(tapData("cat", id, packId(food)));
    expect(
      await one(db, "select category, amount::float amount, note from budget_transactions where expense_id = $1", [id])
    ).toEqual({ category: "Food", amount: 12.5, note: "Jollibee" });
  });

  it("Correct with a remembered category just confirms", async () => {
    const id = await newTap({ category: "Food" });
    expect((await press(tapData("ok", id))).text).toMatch(/^✓ Confirmed/);
  });

  it("changing the card moves the ledger entry", async () => {
    const savings = await newAccount(db, user, 50);
    const cash = (
      await one<{ id: string }>(
        db,
        "insert into financial_accounts (user_id, name, account_type, savings_account_id) values ($1, 'Trust', 'cash', $2) returning id",
        [user, savings]
      )
    ).id;
    vi.mocked(loadPayFromAccountsForExpense).mockResolvedValue([
      { id: cash, name: "Trust", accountType: "cash", balance: 50 },
      { id: visa, name: "Visa", accountType: "credit_card", balance: null },
    ]);
    const id = await newTap();
    const cards = await press(tapData("cards", id));
    expect(buttons(cards).map((b) => b.text)).toEqual(["Visa", "Trust (cash)", "Back"]);
    const rows = () => count(db, "select count(*) n from budget_transactions where expense_id = $1 and amount = 12.5", [id]);

    const view = await press(buttons(cards)[0]!.callback_data);
    expect(view.text).toContain("Card: Visa");
    expect(await rows()).toBe(1);
    await press(buttons(cards)[0]!.callback_data); // pressed twice
    expect(await rows()).toBe(1);

    await press(buttons(cards)[1]!.callback_data);
    expect(await rows()).toBe(0);
    expect(await balanceOf(db, "user_savings_accounts", savings)).toBe(37.5);

    await press(buttons(cards)[0]!.callback_data);
    expect(await balanceOf(db, "user_savings_accounts", savings)).toBe(50);
  });

  it("a card change that can't be paid changes nothing", async () => {
    const savings = await newAccount(db, user, 1);
    const cash = (
      await one<{ id: string }>(
        db,
        "insert into financial_accounts (user_id, name, account_type, savings_account_id) values ($1, 'Empty', 'cash', $2) returning id",
        [user, savings]
      )
    ).id;
    const id = await newTap();
    await press(tapData("card", id, packId(visa)));
    await expect(press(tapData("card", id, packId(cash)))).rejects.toThrow(/Insufficient/);
    expect((await expense(id)).financial_account_id).toBe(visa);
    expect(await count(db, "select count(*) n from budget_transactions where expense_id = $1", [id])).toBe(1);
  });

  it("can't touch someone else's expense, account or category", async () => {
    const other = await createUser(db);
    await db.query(
      "insert into telegram_links (user_id, telegram_user_id, telegram_chat_id) values ($1, 2, 100)", [other]
    );
    const id = await newTap();
    expect((await press(tapData("ok", id), other, 100)).text).toBe("This expense no longer exists.");
    await expect(press(tapData("ok", id), user, 100)).rejects.toThrow("User scope mismatch");

    const theirs = await one<{ id: string }>(
      db, "insert into financial_accounts (user_id, name, account_type) values ($1, 'X', 'credit_card') returning id", [other]
    );
    await expect(press(tapData("card", id, packId(theirs.id)))).rejects.toThrow("Invalid financial account");
    const line = await one<{ id: string }>(
      db, "insert into budget_lines (user_id, category, line_type) values ($1, 'Secret', 'spend') returning id", [other]
    );
    expect((await press(tapData("cat", id, packId(line.id)))).text).toMatch(/^Pick a category/);
    expect((await expense(id)).category).toBe("");
  });
});
