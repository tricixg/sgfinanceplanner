/** log-expense Edge Function: payload parsing, and the row it writes through 073 + 088. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  buildExpenseRpcArgs, findRemembered, hashIngestKey, matchCard, merchantPattern, parseSgdAmount, type PastExpense,
} from "../functions/log-expense/tap";
import { hashApplePayKey } from "@/lib/apple-pay/keys";
import { createTestDb, createUser, type TestDb } from "./test-db";
import { one } from "./fixtures";

const cards = [
  { id: "a", name: "DBS Altitude Visa" },
  { id: "b", name: "DBS Woman's World Mastercard" },
];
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
  it("uses the newest categorised expense, ignoring case and a card suffix", () => {
    const rows = [past("Jollibee", ""), past("jollibee (Amex)", "Food"), past("Jollibee", "Family")];
    expect(findRemembered("JOLLIBEE", rows)?.category).toBe("Food");
  });
  it("doesn't match a longer merchant name", () => {
    expect(findRemembered("Grab", [past("GrabFood", "Food"), past("Grab home", "Transport")])).toBeNull();
  });
  it("escapes wildcards", () => {
    expect(merchantPattern("50%_off")).toBe("50\\%\\_off%");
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

  const save = async (body: Record<string, unknown>, accounts: { id: string; name: string }[], past: PastExpense[] = []) => {
    const args = buildExpenseRpcArgs(body, user, accounts, past, now)!;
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
      [{ id: card.id, name: "DBS Altitude Visa" }]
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
    const exp = await save({ amount: "S$5", merchant: "Jollibee" }, [], [
      { note: "jollibee", category: "Food", budget_line_id: line.id },
    ]);
    expect(exp).toMatchObject({ category: "Food", budget_line_id: line.id });
  });

  it("unknown card: still saved, with the card name in the note", async () => {
    const exp = await save({ amount: "S$1.00", merchant: "Test", card: "Amex" }, []);
    expect(exp).toMatchObject({ note: "Test (Amex)", financial_account_id: null });
  });
});
