/** log-expense Edge Function: payload parsing, and the row it writes through 073 + 088. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  buildExpenseRpcArgs, chooseAccount, exactPattern, findRemembered, hashIngestKey, matchCard, parseSgdAmount,
  tapRequestIds,
  type CardAccount, type PastExpense,
} from "../functions/log-expense/tap";
import { hashApplePayKey } from "@/lib/apple-pay/keys";
import { createTestDb, createUser, type TestDb } from "./test-db";
import { balanceOf, newAccount, one } from "./fixtures";

const account = (id: string, name: string, type = "credit_card", savings: string | null = null): CardAccount => ({
  id, name, account_type: type, savings_account_id: savings,
});
const cards = [account("a", "DBS Altitude Visa"), account("b", "DBS Woman's World Mastercard")];
const now = new Date("2026-12-23T17:30:05Z"); // 24 Dec 01:30 in Singapore

describe("parseSgdAmount", () => {
  it.each([["S$12.50", 12.5], ["$1,234.50", 1234.5], ["SGD 8", 8], ["8.10 SGD", 8.1], [3.2, 3.2]])(
    "%s → %s", (raw, want) => expect(parseSgdAmount(raw)).toBe(want)
  );
  it.each(["US$5.00", "¥1200", "€3", "RM10", "12,50", "-S$4", "0", "", null, undefined])(
    "rejects %s", (raw) => expect(parseSgdAmount(raw)).toBeNull()
  );
});

describe("matchCard", () => {
  it("ignores case and punctuation, and accepts a longer Wallet name", () => {
    expect(matchCard("dbs womans world mastercard", cards)?.id).toBe("b");
    expect(matchCard("DBS Altitude Visa Signature", cards)?.id).toBe("a");
  });
  it("doesn't guess between cards or match nothing", () => {
    expect(matchCard("DBS", cards)).toBeNull();
    expect(matchCard("Amex", cards)).toBeNull();
    expect(matchCard("", cards)).toBeNull();
  });
});

describe("tapRequestIds", () => {
  const tap = { amount: "S$12.50", merchant: "Jollibee", card: "DBS Altitude Visa" };
  const at = (s: number) => new Date(Date.UTC(2026, 11, 23, 4, 0, s));
  it("is the same for a repeat, however the amount or name is written", async () => {
    const [id] = await tapRequestIds(tap, at(0));
    expect(await tapRequestIds({ ...tap, amount: 12.5, merchant: "JOLLIBEE " }, at(29))).toContain(id);
    expect(id.length).toBeLessThanOrEqual(100);
  });
  it("still finds a repeat that crosses into the next slot", async () => {
    const [id] = await tapRequestIds(tap, at(29));
    const [current, previous] = await tapRequestIds(tap, at(31));
    expect(current).not.toBe(id);
    expect(previous).toBe(id);
  });
  it("differs by amount, merchant and card", async () => {
    const [id] = await tapRequestIds(tap, at(0));
    for (const other of [{ amount: "S$12.51" }, { merchant: "KFC" }, { card: "Amex" }]) {
      expect(await tapRequestIds({ ...tap, ...other }, at(0))).not.toContain(id);
    }
  });
});

describe("chooseAccount", () => {
  const all = [...cards, account("c", "Trust Bank", "cash", "s1")];
  it("prefers the account last used for that Wallet card", () => {
    expect(chooseAccount("DBS Altitude Visa", all, "b")?.id).toBe("b");
    expect(chooseAccount("Trust", all, "c")?.id).toBe("c");
  });
  it("falls back to a credit card by name, never a cash account", () => {
    expect(chooseAccount("DBS Altitude Visa", all, "deleted")?.id).toBe("a");
    expect(chooseAccount("Trust Bank", all, null)).toBeNull();
  });
});

describe("apple_pay_keys", () => {
  let db: TestDb;
  beforeAll(async () => {
    db = await createTestDb();
  }, 120_000);
  afterAll(async () => {
    await db?.close();
  });

  it("app and Edge Function hash a key the same way", async () => {
    expect(await hashIngestKey("abc123")).toBe(hashApplePayKey("abc123"));
  });

  it("users can only see and write their own key", async () => {
    const [alice, bob] = [await createUser(db), await createUser(db)];
    const insert = "insert into apple_pay_keys (user_id, key_hash) values ($1, $2)";
    await db.asUser(alice, insert, [alice, hashApplePayKey("alice")]);
    await expect(db.asUser(alice, insert, [bob, hashApplePayKey("x")])).rejects.toThrow(/row-level security/);
    expect(await db.asUser(bob, "select * from apple_pay_keys")).toEqual([]);
    await db.asUser(bob, "delete from apple_pay_keys");
    expect(await db.asUser(alice, "select user_id from apple_pay_keys")).toEqual([{ user_id: alice }]);
  });

  it("two users can't share a key", async () => {
    const [a, b] = [await createUser(db), await createUser(db)];
    const insert = "insert into apple_pay_keys (user_id, key_hash) values ($1, $2)";
    await db.query(insert, [a, hashApplePayKey("same")]);
    await expect(db.query(insert, [b, hashApplePayKey("same")])).rejects.toThrow(/unique/);
  });
});

describe("merchant memory", () => {
  const past = (note: string, category: string): PastExpense => ({ note, category, budget_line_id: null });
  it("uses the newest categorised expense, ignoring case", () => {
    const rows = [past("Jollibee", ""), past("jollibee", "Food"), past("Jollibee", "Family")];
    expect(findRemembered("JOLLIBEE", rows)?.category).toBe("Food");
  });
  it("doesn't match a longer merchant name", () => {
    expect(findRemembered("Grab", [past("GrabFood", "Food"), past("Grab home", "Transport")])).toBeNull();
  });
  it("escapes wildcards", () => {
    expect(exactPattern("50%_off")).toBe("50\\%\\_off");
  });
});

describe("expense written by a tap", () => {
  let db: TestDb;
  let user: string;
  beforeAll(async () => {
    db = await createTestDb();
    user = await createUser(db);
  }, 120_000);
  afterAll(async () => {
    await db?.close();
  });

  const save = async (body: Record<string, unknown>, acct: CardAccount | null, past: PastExpense[] = []) => {
    const args = buildExpenseRpcArgs(body, user, acct, past, now)!;
    const r = await one<{ r: { expense: Record<string, unknown> } }>(
      db,
      "select expense_create_with_ledger(p_user_id => $1, p_expense => $2::jsonb, p_ledger => $3::jsonb) r",
      [user, JSON.stringify(args.p_expense), args.p_ledger && JSON.stringify(args.p_ledger)]
    );
    return r.r.expense;
  };

  it("known card: linked expense + card ledger row, SGT date", async () => {
    const card = await one<{ id: string }>(
      db,
      "insert into financial_accounts (user_id, name, account_type) values ($1, 'DBS Altitude Visa', 'credit_card') returning id",
      [user]
    );
    const exp = await save(
      { amount: "S$12.50", merchant: "Jollibee", card: "DBS Altitude Visa" },
      account(card.id, "DBS Altitude Visa")
    );
    expect(exp).toMatchObject({
      amount: 12.5, note: "Jollibee", category: "", entry_source: "apple_pay",
      spent_at: "2026-12-24", spent_time: "01:30:05", financial_account_id: card.id,
    });
    const row = await one<{ amount: string; ledger: string }>(
      db, "select amount, ledger from budget_transactions where expense_id = $1", [exp.id]
    );
    expect([Number(row.amount), row.ledger]).toEqual([12.5, "DBS Altitude Visa"]);
  });

  it("known merchant: reuses category and budget line", async () => {
    const line = await one<{ id: string }>(
      db, "insert into budget_lines (user_id, category, line_type) values ($1, 'Food', 'spend') returning id", [user]
    );
    const exp = await save({ amount: "S$5", merchant: "Jollibee" }, null, [
      { note: "jollibee", category: "Food", budget_line_id: line.id },
    ]);
    expect(exp).toMatchObject({ category: "Food", budget_line_id: line.id });
  });

  it("unknown card: still saved, keeping the Wallet name", async () => {
    const exp = await save({ amount: "S$1.00", merchant: "Test", card: "Amex" }, null);
    expect(exp).toMatchObject({ note: "Test", wallet_card: "Amex", financial_account_id: null });
  });

  it("same tap sent twice: one expense, one ledger row", async () => {
    const card = await one<{ id: string }>(
      db,
      "insert into financial_accounts (user_id, name, account_type) values ($1, 'Repeat Card', 'credit_card') returning id",
      [user]
    );
    const body = { amount: "S$7.77", merchant: "Repeat", card: "Repeat Card" };
    const [requestId] = await tapRequestIds(body, now);
    const args = buildExpenseRpcArgs(body, user, account(card.id, "Repeat Card"), [], now, requestId)!;
    const send = () =>
      one<{ r: { expense: { id: string }; replayed: boolean } }>(
        db,
        "select expense_create_with_ledger(p_user_id => $1, p_expense => $2::jsonb, p_ledger => $3::jsonb, p_client_request_id => $4) r",
        [user, JSON.stringify(args.p_expense), JSON.stringify(args.p_ledger), args.p_client_request_id]
      );
    const [a, b] = await Promise.all([send(), send()]);
    expect([a.r.replayed, b.r.replayed].sort()).toEqual([false, true]);
    expect(b.r.expense.id).toBe(a.r.expense.id);
    const rows = await one<{ n: number }>(
      db, "select count(*)::int n from budget_transactions where financial_account_id = $1", [card.id]
    );
    expect(rows.n).toBe(1);
  });

  it("cash account: withdraws from its savings account", async () => {
    const savings = await newAccount(db, user, 20);
    const cash = await one<{ id: string }>(
      db,
      "insert into financial_accounts (user_id, name, account_type, savings_account_id) values ($1, 'Trust', 'cash', $2) returning id",
      [user, savings]
    );
    await save({ amount: "5", merchant: "Kopi" }, account(cash.id, "Trust", "cash", savings));
    expect(await balanceOf(db, "user_savings_accounts", savings)).toBe(15);
  });
});
