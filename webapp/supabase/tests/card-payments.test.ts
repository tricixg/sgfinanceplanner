/**
 * 096 card statement payments (FIN-01, DATA-02, FIN-05).
 *
 * Pay-then-undo must return the cash account, the balance-transfer loans and
 * the statement to exactly where they started, a repeated request must pay
 * once, and a failure part-way must change nothing.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  applyCardCreditRpc,
  payCardStatementRpc,
  planCardPayment,
  reverseCardCreditRpc,
  undoCardPaymentRpc,
  type BtAllocation,
} from "@/lib/credit-cards/card-statements/pay";
import { createTestDb, createUser, hasRealPostgres, MIGRATIONS_DIR, rpcClientAs, type TestDb } from "./test-db";
import { balanceOf, count, newAccount, one } from "./fixtures";

let db: TestDb;
let alice: string;
let mallory: string;

beforeAll(async () => {
  db = await createTestDb();
  alice = await createUser(db);
  mallory = await createUser(db);
}, 120_000);

afterAll(async () => {
  await db?.close();
});

type Setup = {
  card: string;
  fa: string;
  acct: string;
  stmt: string;
  loans: string[];
};

/** A card whose statement is the bank's full balance (it includes the BTs). */
async function newCardSetup(
  userId: string,
  opts: { statement: number; bts?: number[]; cash?: number }
): Promise<Setup> {
  const acct = await newAccount(db, userId, opts.cash ?? 10_000);
  const { id: fa } = await one<{ id: string }>(
    db,
    `insert into financial_accounts (user_id, name, account_type, savings_account_id)
     values ($1, 'Cash', 'cash', $2) returning id`,
    [userId, acct]
  );
  const { id: card } = await one<{ id: string }>(
    db,
    `insert into credit_cards (user_id, card_key, name) values ($1, $2, 'Card') returning id`,
    [userId, `card-${Math.random().toString(36).slice(2, 10)}`]
  );
  const { id: stmt } = await one<{ id: string }>(
    db,
    `insert into card_statements (user_id, credit_card_id, statement_close_date, cycle_start_date,
       cycle_end_date, payment_due_date, actual_amount, amount_includes_prior_balance)
     values ($1, $2, '2026-11-15', '2026-10-16', '2026-11-15', '2026-12-05', $3, true) returning id`,
    [userId, card, opts.statement]
  );
  const loans: string[] = [];
  for (const [i, bt] of (opts.bts ?? []).entries()) {
    const { id } = await one<{ id: string }>(
      db,
      `insert into other_loans (user_id, name, loan_type, principal, outstanding, source_credit_card_id, due_date)
       values ($1, 'BT', 'balance_transfer', $2, $2, $3, $4) returning id`,
      [userId, bt, card, `2027-0${i + 1}-01`]
    );
    loans.push(id);
  }
  return { card, fa, acct, stmt, loans };
}

type Snapshot = {
  cash: number;
  stmtPaid: number;
  stmtPaidAt: boolean;
  loans: Array<{ outstanding: number; amountPaid: number; paidAt: boolean }>;
  savingsRows: number;
};

async function snapshot(s: Setup): Promise<Snapshot> {
  const stmt = await one<{ amount_paid: string; paid_at: string | null }>(
    db,
    "select amount_paid, paid_at from card_statements where id = $1",
    [s.stmt]
  );
  const loans = [];
  for (const id of s.loans) {
    const l = await one<{ outstanding: string; amount_paid: string; paid_at: string | null }>(
      db,
      "select outstanding, amount_paid, paid_at from other_loans where id = $1",
      [id]
    );
    loans.push({ outstanding: Number(l.outstanding), amountPaid: Number(l.amount_paid), paidAt: l.paid_at != null });
  }
  return {
    cash: await balanceOf(db, "user_savings_accounts", s.acct),
    stmtPaid: Number(stmt.amount_paid),
    stmtPaidAt: stmt.paid_at != null,
    loans,
    savingsRows: await count(db, "select count(*) n from savings_transactions where account_id = $1", [s.acct]),
  };
}

/** What the app does before calling the database: outstanding and the BT split. */
async function plan(s: Setup, amount: number): Promise<{ allocations: BtAllocation[]; expectedPaid: number }> {
  const stmt = await one<{ actual_amount: string; amount_paid: string; interest_accrued: string }>(
    db,
    "select actual_amount, amount_paid, interest_accrued from card_statements where id = $1",
    [s.stmt]
  );
  const outstanding = Math.max(
    0,
    Math.round((Number(stmt.actual_amount) + Number(stmt.interest_accrued) - Number(stmt.amount_paid)) * 100) / 100
  );
  const rows = await db.query<{ id: string; outstanding: string }>(
    `select id, outstanding from other_loans
     where user_id = (select user_id from card_statements where id = $1)
       and loan_type = 'balance_transfer' and source_credit_card_id = $2
       and paid_at is null and outstanding > 0
     order by due_date asc nulls last, created_at asc`,
    [s.stmt, s.card]
  );
  return {
    allocations: planCardPayment(
      amount,
      outstanding,
      rows.map((r) => ({ id: r.id, outstanding: Number(r.outstanding) }))
    ),
    expectedPaid: Number(stmt.amount_paid),
  };
}

async function pay(userId: string, s: Setup, amount: number, clientRequestId?: string) {
  const { allocations, expectedPaid } = await plan(s, amount);
  return payCardStatementRpc(rpcClientAs(db, userId), {
    userId,
    statementId: s.stmt,
    amount,
    financialAccountId: s.fa,
    interestAccrued: 0,
    btAllocations: allocations,
    expectedAmountPaid: expectedPaid,
    note: "Card payment",
    clientRequestId: clientRequestId ?? null,
  });
}

async function undo(userId: string, s: Setup, paymentId?: string) {
  return undoCardPaymentRpc(rpcClientAs(db, userId), {
    userId,
    statementId: s.stmt,
    paymentId: paymentId ?? null,
    interestAccrued: 0,
  });
}

describe("card statement pay and undo (FIN-01)", () => {
  // The audit's examples plus more: [statement incl. BT, BT, payment]. The old
  // undo guessed the BT part and got all but the 1500/800/1200 case wrong
  // (e.g. 1000 incl. 300 paid in full restored 0 instead of 300).
  const cases: Array<[number, number, number]> = [
    [1000, 300, 1000],
    [3000, 1200, 3000],
    [1500, 800, 1200],
    [1000, 300, 900],
    [2000, 1500, 2000],
    [3000, 1200, 2500],
    [800, 800, 800],
    [1500, 800, 1500],
    [1234.56, 400.01, 1000.33],
    [500, 0, 250.5],
  ];

  it.each(cases)("statement %s incl. BT %s, pay %s, undo: everything back exactly", async (statement, bt, amount) => {
    const s = await newCardSetup(alice, { statement, bts: bt > 0 ? [bt] : [] });
    const before = await snapshot(s);

    const paid = await pay(alice, s, amount);
    const nonBt = statement - bt;
    const expectedBt = Math.round(Math.max(0, amount - nonBt) * 100) / 100;
    const after = await snapshot(s);
    expect(after.cash).toBeCloseTo(before.cash - amount, 2);
    expect(after.stmtPaid).toBeCloseTo(amount, 2);
    expect(after.stmtPaidAt).toBe(amount >= statement);
    if (bt > 0) {
      expect(after.loans[0]!.outstanding).toBeCloseTo(bt - expectedBt, 2);
    }
    const stored = await one<{ bt_allocations: Array<{ amount: number }> }>(
      db,
      "select bt_allocations from card_statement_payments where id = $1",
      [paid.paymentId]
    );
    const storedBt = stored.bt_allocations.reduce((sum, a) => sum + Number(a.amount), 0);
    expect(storedBt).toBeCloseTo(expectedBt, 2);

    await undo(alice, s);
    expect(await snapshot(s)).toEqual(before);
  });

  it("several BT loans: split in due order, undone exactly", async () => {
    const s = await newCardSetup(alice, { statement: 2000, bts: [300, 500] });
    const before = await snapshot(s);
    await pay(alice, s, 1900); // 1200 non-BT, then 300 + 400
    const mid = await snapshot(s);
    expect(mid.loans.map((l) => l.outstanding)).toEqual([0, 100]);
    expect(mid.loans[0]!.paidAt).toBe(true);
    await undo(alice, s);
    expect(await snapshot(s)).toEqual(before);
  });

  it("two part-payments: undo the latest, then the earlier one, both exact", async () => {
    const s = await newCardSetup(alice, { statement: 1000, bts: [300] });
    const start = await snapshot(s);
    const first = await pay(alice, s, 600);
    const afterFirst = await snapshot(s);
    const second = await pay(alice, s, 300); // 100 non-BT + 200 BT
    const link = () =>
      one<{ tx: string | null }>(db, "select payment_savings_transaction_id tx from card_statements where id = $1", [s.stmt]);
    const firstTx = await one<{ tx: string }>(
      db,
      "select savings_transaction_id tx from card_statement_payments where id = $1",
      [first.paymentId]
    );
    expect((await link()).tx).not.toBe(firstTx.tx);

    await undo(alice, s, second.paymentId);
    expect(await snapshot(s)).toEqual(afterFirst);
    // The statement now links to the earlier payment, so it can be undone too.
    expect((await link()).tx).toBe(firstTx.tx);

    await undo(alice, s);
    expect(await snapshot(s)).toEqual(start);
    expect((await link()).tx).toBeNull();
  });

  it("undoing the same payment twice changes nothing the second time", async () => {
    const s = await newCardSetup(alice, { statement: 1000, bts: [300] });
    const first = await pay(alice, s, 400);
    const afterFirst = await snapshot(s);
    const second = await pay(alice, s, 600);
    await undo(alice, s, second.paymentId);
    const again = await undo(alice, s, second.paymentId);
    expect(again.replayed).toBe(true);
    expect(await snapshot(s)).toEqual(afterFirst);
    expect(first.replayed).toBe(false);
  });

  it("a payment whose cash row was deleted some other way counts as no longer in place", async () => {
    const s = await newCardSetup(alice, { statement: 1000, bts: [300] });
    const first = await pay(alice, s, 400);
    const second = await pay(alice, s, 600);
    // E.g. the app before this change deleted the cash row directly.
    await db.query("update card_statement_payments set savings_transaction_id = null where id = $1", [second.paymentId]);
    const before = await snapshot(s);
    expect((await undo(alice, s, second.paymentId)).replayed).toBe(true);
    expect(await snapshot(s)).toEqual(before);
    // Undo without an id skips it and takes the earlier payment.
    await undo(alice, s);
    const after = await snapshot(s);
    expect(after.stmtPaid).toBeCloseTo(before.stmtPaid - 400, 2);
    expect(first.replayed).toBe(false);
  });

  it("refuses to undo an older payment whose split is unknown, and changes nothing", async () => {
    const s = await newCardSetup(alice, { statement: 1000, bts: [300] });
    const paid = await pay(alice, s, 1000);
    await db.query("update card_statement_payments set bt_allocations = null, legacy = true where id = $1", [paid.paymentId]);
    const before = await snapshot(s);
    await expect(undo(alice, s)).rejects.toThrow(/can't be undone automatically/);
    expect(await snapshot(s)).toEqual(before);
  });

  it("someone else can't pay or undo the statement", async () => {
    const s = await newCardSetup(alice, { statement: 500 });
    await expect(
      payCardStatementRpc(rpcClientAs(db, mallory), {
        userId: mallory,
        statementId: s.stmt,
        amount: 10,
        financialAccountId: s.fa,
        interestAccrued: 0,
        btAllocations: [],
      })
    ).rejects.toThrow("Statement not found");
    await pay(alice, s, 100);
    await expect(undo(mallory, s)).rejects.toThrow("Statement not found");
  });
});

describe("card statement pay is one transaction (DATA-02)", () => {
  it("the same request key twice pays once", async () => {
    const s = await newCardSetup(alice, { statement: 1000, bts: [300] });
    const before = await snapshot(s);
    const a = await pay(alice, s, 1000, "card-pay-key-0001");
    const b = await payCardStatementRpc(rpcClientAs(db, alice), {
      userId: alice,
      statementId: s.stmt,
      amount: 1000,
      financialAccountId: s.fa,
      interestAccrued: 0,
      btAllocations: [],
      clientRequestId: "card-pay-key-0001",
    });
    expect(a.replayed).toBe(false);
    expect(b.replayed).toBe(true);
    expect(b.paymentId).toBe(a.paymentId);
    const after = await snapshot(s);
    expect(after.cash).toBeCloseTo(before.cash - 1000, 2);
    expect(after.savingsRows).toBe(before.savingsRows + 1);
    expect(await count(db, "select count(*) n from card_statement_payments where card_statement_id = $1", [s.stmt])).toBe(1);
  });

  async function expectNothingChanged(s: Setup, before: Snapshot) {
    expect(await snapshot(s)).toEqual(before);
    expect(await count(db, "select count(*) n from card_statement_payments where card_statement_id = $1", [s.stmt])).toBe(0);
  }

  it("a balance transfer that changed after the page loaded: refused, nothing changed", async () => {
    const s = await newCardSetup(alice, { statement: 1000, bts: [300] });
    const before = await snapshot(s);
    await expect(
      payCardStatementRpc(rpcClientAs(db, alice), {
        userId: alice,
        statementId: s.stmt,
        amount: 1000,
        financialAccountId: s.fa,
        interestAccrued: 0,
        btAllocations: [{ loanId: s.loans[0]!, amount: 350 }],
      })
    ).rejects.toThrow(/balance transfer has changed/);
    await expectNothingChanged(s, before);
  });

  it("a statement that changed after the page loaded: refused, nothing changed", async () => {
    const s = await newCardSetup(alice, { statement: 1000 });
    const before = await snapshot(s);
    await expect(
      payCardStatementRpc(rpcClientAs(db, alice), {
        userId: alice,
        statementId: s.stmt,
        amount: 100,
        financialAccountId: s.fa,
        interestAccrued: 0,
        btAllocations: [],
        expectedAmountPaid: 50,
      })
    ).rejects.toThrow(/statement has changed/);
    await expectNothingChanged(s, before);
  });

  it("not enough cash: refused, nothing changed", async () => {
    const s = await newCardSetup(alice, { statement: 1000, bts: [300], cash: 500 });
    const before = await snapshot(s);
    await expect(pay(alice, s, 1000)).rejects.toThrow("Insufficient balance");
    await expectNothingChanged(s, before);
  });

  it("more than is owed: refused, nothing changed", async () => {
    const s = await newCardSetup(alice, { statement: 1000 });
    const before = await snapshot(s);
    await expect(pay(alice, s, 1000.5)).rejects.toThrow("Payment exceeds outstanding balance (1000)");
    await expectNothingChanged(s, before);
  });

  it("a BT split bigger than the payment: refused, nothing changed", async () => {
    const s = await newCardSetup(alice, { statement: 1000, bts: [300] });
    const before = await snapshot(s);
    await expect(
      payCardStatementRpc(rpcClientAs(db, alice), {
        userId: alice,
        statementId: s.stmt,
        amount: 100,
        financialAccountId: s.fa,
        interestAccrued: 0,
        btAllocations: [{ loanId: s.loans[0]!, amount: 200 }],
      })
    ).rejects.toThrow();
    await expectNothingChanged(s, before);
  });
});

describe("reimbursement credits on a statement", () => {
  it("apply then reverse puts the BT and statement back exactly", async () => {
    const s = await newCardSetup(alice, { statement: 1000, bts: [300] });
    const before = await snapshot(s);
    const { allocations, expectedPaid } = await plan(s, 900);
    const { creditId } = await applyCardCreditRpc(rpcClientAs(db, alice), {
      userId: alice,
      statementId: s.stmt,
      amount: 900,
      interestAccrued: 0,
      btAllocations: allocations,
      expectedAmountPaid: expectedPaid,
    });
    const mid = await snapshot(s);
    expect(mid.loans[0]!.outstanding).toBe(100);
    expect(mid.cash).toBe(before.cash);
    expect(await reverseCardCreditRpc(rpcClientAs(db, alice), { userId: alice, creditId, interestAccrued: 0 })).toBe(true);
    expect(await snapshot(s)).toEqual(before);
    expect(await reverseCardCreditRpc(rpcClientAs(db, alice), { userId: alice, creditId, interestAccrued: 0 })).toBe(false);
  });
});

describe("migration 096 backfill of older payments", () => {
  it("knows the split is zero when the card's BTs were never paid down, otherwise leaves it unknown", async () => {
    const plain = await newCardSetup(alice, { statement: 400 });
    const withBt = await newCardSetup(alice, { statement: 400, bts: [200] });
    for (const s of [plain, withBt]) {
      const { id: tx } = await one<{ id: string }>(
        db,
        `insert into savings_transactions (user_id, account_id, kind, amount, note)
         values ($1, $2, 'withdrawal', -400, 'old card payment') returning id`,
        [alice, s.acct]
      );
      await db.query(
        "update card_statements set amount_paid = 400, payment_savings_transaction_id = $2, payment_financial_account_id = $3 where id = $1",
        [s.stmt, tx, s.fa]
      );
    }
    await db.query("update other_loans set outstanding = 0, amount_paid = 200 where id = $1", [withBt.loans[0]]);

    await db.exec(readFileSync(path.join(MIGRATIONS_DIR, "096_card_statement_payments.sql"), "utf8"));

    const row = (s: Setup) =>
      one<{ amount: string; bt_allocations: unknown; legacy: boolean }>(
        db,
        "select amount, bt_allocations, legacy from card_statement_payments where card_statement_id = $1",
        [s.stmt]
      );
    const p = await row(plain);
    expect(Number(p.amount)).toBe(400);
    expect(p.bt_allocations).toEqual([]);
    expect(p.legacy).toBe(true);
    expect((await row(withBt)).bt_allocations).toBeNull();

    // The known one undoes cleanly; the unknown one is refused.
    const before = await snapshot(plain);
    await undo(alice, plain);
    const after = await snapshot(plain);
    expect(after.cash).toBeCloseTo(before.cash + 400, 2);
    expect(after.stmtPaid).toBe(0);
    await expect(undo(alice, withBt)).rejects.toThrow(/can't be undone automatically/);
  });
});

describe.skipIf(!hasRealPostgres)("concurrency (real Postgres, separate connections)", () => {
  it("a double-click with one key pays once", async () => {
    const s = await newCardSetup(alice, { statement: 1000, bts: [300] });
    const before = await snapshot(s);
    const results = await Promise.all(
      Array.from({ length: 5 }, () => pay(alice, s, 1000, "card-pay-double-click"))
    );
    expect(new Set(results.map((r) => r.paymentId)).size).toBe(1);
    expect((await snapshot(s)).cash).toBeCloseTo(before.cash - 1000, 2);
  });

  it("parallel full payments with different keys: exactly one goes through", async () => {
    const s = await newCardSetup(alice, { statement: 1000, bts: [300] });
    const before = await snapshot(s);
    const plans = await Promise.all(Array.from({ length: 5 }, () => plan(s, 1000)));
    const results = await Promise.allSettled(
      plans.map((p) =>
        payCardStatementRpc(rpcClientAs(db, alice), {
          userId: alice,
          statementId: s.stmt,
          amount: 1000,
          financialAccountId: s.fa,
          interestAccrued: 0,
          btAllocations: p.allocations,
          expectedAmountPaid: p.expectedPaid,
        })
      )
    );
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const after = await snapshot(s);
    expect(after.cash).toBeCloseTo(before.cash - 1000, 2);
    expect(after.loans[0]!.outstanding).toBe(0);
  });
});
