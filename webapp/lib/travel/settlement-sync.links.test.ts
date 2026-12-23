/**
 * DATA-09: a deleted deposit or repayment expense finds its travel settlement
 * by id, so renaming the trip or companion no longer breaks the link.
 */
import { beforeEach, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  syncSettlementAfterDepositDelete,
  syncSettlementAfterExpenseDelete,
} from "@/lib/travel/settlement-sync";
import { linkSettlementRecords } from "@/lib/travel/settlement-records";
import {
  travelCompanionRepaymentNote,
  travelReimbursementDepositNote,
  travelShareReimbursementNote,
} from "@/lib/travel/settlement-ledger";

type Row = Record<string, unknown>;
type Tables = Record<string, Row[]>;

/** Just enough of the Supabase query builder for settlement-sync, over in-memory tables. */
function fakeSupabase(tables: Tables, opts: { missing?: string[] } = {}): SupabaseClient {
  function from(table: string) {
    const filters: ((r: Row) => boolean)[] = [];
    let action: "select" | "update" | "delete" | "insert" = "select";
    let patch: Row = {};
    let inserted: Row[] = [];

    const rows = () => (tables[table] ??= []);
    const run = () => {
      if (opts.missing?.includes(table)) {
        return { data: null, error: { code: "PGRST205", message: `Could not find the table 'public.${table}'` } };
      }
      if (action === "insert") {
        rows().push(...inserted.map((r) => ({ id: crypto.randomUUID(), ...r })));
        return { data: null, error: null };
      }
      const hit = rows().filter((r) => filters.every((f) => f(r)));
      if (action === "update") hit.forEach((r) => Object.assign(r, patch));
      if (action === "delete") {
        tables[table] = rows().filter((r) => !hit.includes(r));
        if (table === "travel_companion_settlements") {
          // on delete cascade
          const ids = new Set(hit.map((r) => r.id));
          tables.travel_settlement_records = (tables.travel_settlement_records ?? []).filter(
            (l) => !ids.has(l.settlement_id)
          );
        }
      }
      return { data: hit.map((r) => ({ ...r })), error: null };
    };

    const builder = {
      select: () => builder,
      insert: (r: Row | Row[]) => {
        action = "insert";
        inserted = Array.isArray(r) ? r : [r];
        return builder;
      },
      update: (p: Row) => {
        action = "update";
        patch = p;
        return builder;
      },
      delete: () => {
        action = "delete";
        return builder;
      },
      eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), builder),
      in: (c: string, vs: unknown[]) => (filters.push((r) => vs.includes(r[c])), builder),
      is: (c: string, v: unknown) => (filters.push((r) => (r[c] ?? null) === v), builder),
      order: () => builder,
      maybeSingle: async () => {
        const res = run();
        return { data: res.data ? (res.data[0] ?? null) : null, error: res.error };
      },
      then: (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) =>
        Promise.resolve(run()).then(resolve, reject),
    };
    return builder;
  }
  return { from } as unknown as SupabaseClient;
}

const USER = "user-1";

let tables: Tables;
let sb: SupabaseClient;

function settlementAmount(id: string): number | undefined {
  const row = tables.travel_companion_settlements.find((s) => s.id === id);
  return row ? Number(row.amount) : undefined;
}

function rename(table: string, id: string, name: string) {
  const row = tables[table].find((r) => r.id === id)!;
  row.name = name;
}

beforeEach(() => {
  tables = {
    travel_trips: [{ id: "trip-1", user_id: USER, name: "Perth" }],
    travel_trip_companions: [
      { id: "comp-1", user_id: USER, trip_id: "trip-1", name: "Amy" },
      { id: "comp-2", user_id: USER, trip_id: "trip-1", name: "Ben" },
    ],
    financial_accounts: [{ id: "fa-1", user_id: USER, savings_account_id: "sa-1" }],
    travel_companion_settlements: [
      {
        id: "set-recv",
        user_id: USER,
        trip_id: "trip-1",
        companion_id: "comp-1",
        direction: "received",
        amount: 300,
        settled_at: "2026-12-17",
        financial_account_id: "fa-1",
        savings_transaction_id: "dep-1",
      },
      {
        id: "set-paid",
        user_id: USER,
        trip_id: "trip-1",
        companion_id: "comp-2",
        direction: "paid",
        amount: 80,
        settled_at: "2026-12-18",
        financial_account_id: "fa-1",
        savings_transaction_id: null,
      },
    ],
    travel_settlement_records: [],
  };
  sb = fakeSupabase(tables);
});

const shareDeposit = (id: string, amount: number) => ({
  id,
  kind: "deposit",
  amount,
  note: travelShareReimbursementNote("Perth", "Amy", { subCategory: "Flight", spentAt: "2026-11-24" }),
  occurredAt: "2026-12-17T04:00:00Z",
  accountId: "sa-1",
});

const lumpDeposit = (id: string, amount: number) => ({
  ...shareDeposit(id, amount),
  note: travelReimbursementDepositNote("Perth"),
});

const repayment = (amount: number) => ({
  id: "exp-1",
  amount,
  category: "Travel",
  note: travelCompanionRepaymentNote("Perth", "Ben"),
  spentAt: "2026-12-18",
  financialAccountId: "fa-1",
});

describe("before the fix: note matching only", () => {
  it("still works while names are unchanged (unlinked legacy money)", async () => {
    await syncSettlementAfterDepositDelete(sb, USER, lumpDeposit("dep-2", 100));
    expect(settlementAmount("set-recv")).toBe(200);
  });

  it("cannot find the settlement once the trip is renamed (the DATA-09 bug)", async () => {
    rename("travel_trips", "trip-1", "Perth & Margaret River");
    await syncSettlementAfterDepositDelete(sb, USER, lumpDeposit("dep-2", 100));
    expect(settlementAmount("set-recv")).toBe(300);
  });
});

describe("linked by id", () => {
  it("reduces the right settlement after the trip is renamed, and removes the link", async () => {
    await linkSettlementRecords(sb, USER, "set-recv", [
      { kind: "savings", id: "dep-1" },
      { kind: "savings", id: "dep-2" },
    ]);
    rename("travel_trips", "trip-1", "Perth & Margaret River");

    await syncSettlementAfterDepositDelete(sb, USER, shareDeposit("dep-2", 120));

    expect(settlementAmount("set-recv")).toBe(180);
    expect(tables.travel_settlement_records.map((r) => r.savings_transaction_id)).toEqual(["dep-1"]);
  });

  it("reduces the right settlement after the companion is renamed", async () => {
    await linkSettlementRecords(sb, USER, "set-recv", [{ kind: "savings", id: "dep-1" }]);
    rename("travel_trip_companions", "comp-1", "Amy Tan");

    await syncSettlementAfterDepositDelete(sb, USER, shareDeposit("dep-1", 50));

    expect(settlementAmount("set-recv")).toBe(250);
  });

  it("removes the settlement when its whole deposit is deleted; the link goes with it", async () => {
    await linkSettlementRecords(sb, USER, "set-recv", [{ kind: "savings", id: "dep-1" }]);
    rename("travel_trips", "trip-1", "WA");

    await syncSettlementAfterDepositDelete(sb, USER, lumpDeposit("dep-1", 300));

    expect(settlementAmount("set-recv")).toBeUndefined();
    expect(tables.travel_settlement_records).toEqual([]);
  });

  it("finds a repayment expense's settlement after both names change", async () => {
    await linkSettlementRecords(sb, USER, "set-paid", [{ kind: "expense", id: "exp-1" }]);
    rename("travel_trips", "trip-1", "WA");
    rename("travel_trip_companions", "comp-2", "Benjamin");

    await syncSettlementAfterExpenseDelete(sb, USER, repayment(30));

    expect(settlementAmount("set-paid")).toBe(50);
    expect(tables.travel_settlement_records).toEqual([]);
  });

  it("never note-matches unlinked money to a settlement that has links of its own", async () => {
    await linkSettlementRecords(sb, USER, "set-recv", [{ kind: "savings", id: "dep-1" }]);

    // Same trip, date and account as set-recv, but not one of its deposits.
    await syncSettlementAfterDepositDelete(sb, USER, lumpDeposit("dep-other", 100));

    expect(settlementAmount("set-recv")).toBe(300);
  });
});

describe("before migration 102 is applied", () => {
  it("linking is skipped and deletes fall back to note matching", async () => {
    sb = fakeSupabase(tables, { missing: ["travel_settlement_records"] });

    await expect(
      linkSettlementRecords(sb, USER, "set-recv", [{ kind: "savings", id: "dep-1" }])
    ).resolves.toBeUndefined();
    await syncSettlementAfterDepositDelete(sb, USER, lumpDeposit("dep-2", 100));

    expect(settlementAmount("set-recv")).toBe(200);
  });
});
