/**
 * DATA-03: undoing a poker session's ledger entry (on edit or delete) must
 * leave the account's ledger rows adding up to its balance. Exercised through
 * the real reversePokerLedger with `.rpc()` run as the signed-in user.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { applyTransaction } from "@/lib/savings/ledger";
import { reversePokerLedger } from "@/lib/poker/ledger-sync";
import type { PokerSession } from "@/lib/poker/types";
import { createTestDb, createUser, rpcClientAs, type TestDb } from "./test-db";
import { balanceOf, count, newAccount, one } from "./fixtures";

let db: TestDb;
let alice: string;

beforeAll(async () => {
  db = await createTestDb();
  alice = await createUser(db);
}, 120_000);

afterAll(async () => {
  await db?.close();
});

function session(savingsTransactionId: string | null): PokerSession {
  return {
    id: "s1",
    userId: alice,
    sessionType: "cash_game",
    playedAt: "2026-05-01",
    buyIn: 300,
    cashOut: 100,
    location: "Home",
    isOnline: false,
    tournamentName: null,
    gameId: null,
    game: null,
    eventName: null,
    tournamentResult: null,
    tournamentPlace: null,
    tournamentEntries: null,
    amountWon: null,
    rebuyAmount: 0,
    bountyAmount: 0,
    hours: null,
    note: "",
    currency: "SGD",
    fxRateToSgd: 1,
    fxRateManual: false,
    financialAccountId: "fa",
    savingsTransactionId,
    createdAt: "",
  } as PokerSession;
}

async function rowTotal(accountId: string): Promise<number> {
  const r = await one<{ total: string | null }>(
    db,
    "select coalesce(sum(amount), 0) as total from savings_transactions where account_id = $1",
    [accountId]
  );
  return Number(r.total);
}

describe("reversePokerLedger", () => {
  it("restores the balance and removes the row, leaving no reversal row behind", async () => {
    const acct = await newAccount(db, alice, 0);
    const sb = rpcClientAs(db, alice);
    await applyTransaction(sb, { userId: alice, accountId: acct, amount: 1000, note: "Salary" });
    const loss = await applyTransaction(sb, {
      userId: alice,
      accountId: acct,
      amount: -200,
      kind: "withdrawal",
      note: "Poker · @ Home",
      excludeFromBudget: true,
    });
    expect(await balanceOf(db, "user_savings_accounts", acct)).toBe(800);

    await reversePokerLedger(sb, alice, session(loss.id));

    expect(await balanceOf(db, "user_savings_accounts", acct)).toBe(1000);
    expect(await rowTotal(acct)).toBe(1000);
    expect(await count(db, "select count(*) as n from savings_transactions where account_id = $1", [acct])).toBe(1);
    expect(
      await count(db, "select count(*) as n from savings_transactions where note like 'Reversal:%' and user_id = $1", [alice])
    ).toBe(0);
  });

  it("keeps balance and ledger rows equal across an edit (undo, then a new result)", async () => {
    const acct = await newAccount(db, alice, 0);
    const sb = rpcClientAs(db, alice);
    await applyTransaction(sb, { userId: alice, accountId: acct, amount: 1000 });
    const first = await applyTransaction(sb, { userId: alice, accountId: acct, amount: -200, kind: "withdrawal" });

    // Edit: the session is now a 300 win.
    await reversePokerLedger(sb, alice, session(first.id));
    await applyTransaction(sb, { userId: alice, accountId: acct, amount: 300, kind: "deposit" });

    expect(await balanceOf(db, "user_savings_accounts", acct)).toBe(1300);
    expect(await rowTotal(acct)).toBe(1300);
  });

  it("does nothing when the session has no ledger row, or the row is already gone", async () => {
    const acct = await newAccount(db, alice, 500);
    const sb = rpcClientAs(db, alice);
    await reversePokerLedger(sb, alice, session(null));
    await reversePokerLedger(sb, alice, session("00000000-0000-0000-0000-000000000000"));
    expect(await balanceOf(db, "user_savings_accounts", acct)).toBe(500);
  });
});
