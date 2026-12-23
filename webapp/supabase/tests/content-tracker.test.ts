/**
 * 092 to 094 content tracker: lib/content/load.ts and commission-load.ts run against the real schema as the signed-in
 * user, so constraints, RLS and the savings ledger all apply.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  createContentJob,
  createContentPayout,
  deleteContentJob,
  deleteContentPayout,
  loadContentBundle,
  updateContentJob,
} from "@/lib/content/load";
import {
  deleteCommissionWeek,
  logCommissionWeek,
  payCommissionWeeks,
  saveCommissionWeek,
  undoCommissionPayment,
} from "@/lib/content/commission-load";
import { applyTransaction } from "@/lib/savings/ledger";
import { balanceOf, newAccount } from "./fixtures";
import { createTestDb, createUser, rpcClientAs, type Row, type TestDb } from "./test-db";

/** Just enough of the PostgREST query builder for lib/content/load.ts, run as `userId`. */
function clientAs(db: TestDb, userId: string): SupabaseClient {
  class Query implements PromiseLike<{ data: unknown; error: { message: string } | null }> {
    private verb: "select" | "insert" | "update" | "delete" | "upsert" = "select";
    private rows: Row[] = [];
    private where: string[] = [];
    private params: unknown[] = [];
    private tail = "";
    private orders: string[] = [];
    private one: "" | "single" | "maybe" = "";
    constructor(private table: string) {}
    private p(v: unknown) {
      this.params.push(v);
      return `$${this.params.length}`;
    }
    select() { return this; }
    insert(r: Row) { this.verb = "insert"; this.rows = [r]; return this; }
    upsert(r: Row[]) { this.verb = "upsert"; this.rows = r; return this; }
    update(r: Row) { this.verb = "update"; this.rows = [r]; return this; }
    delete() { this.verb = "delete"; return this; }
    eq(c: string, v: unknown) { this.where.push(`${c}::text = ${this.p(String(v))}`); return this; }
    in(c: string, v: string[]) {
      this.where.push(v.length ? `${c}::text in (${v.map((x) => this.p(x)).join(",")})` : "false");
      return this;
    }
    is(c: string) { this.where.push(`${c} is null`); return this; }
    not(c: string) { this.where.push(`${c} is not null`); return this; }
    gt(c: string, v: number) { this.where.push(`${c} > ${Number(v)}`); return this; }
    order(c: string, o?: { ascending: boolean }) {
      this.orders.push(`${c} ${o?.ascending === false ? "desc" : "asc"}`);
      return this;
    }
    limit(n: number) { this.tail = ` limit ${n}`; return this; }
    range(a: number, b: number) { this.tail = ` limit ${b - a + 1} offset ${a}`; return this; }
    single() { this.one = "single"; return this; }
    maybeSingle() { this.one = "maybe"; return this; }

    private async run() {
      const out: Row[] = [];
      try {
        if (this.verb === "insert" || this.verb === "upsert") {
          for (const row of this.rows) {
            const cols = Object.keys(row);
            const conflict =
              this.verb === "upsert"
                ? ` on conflict (id) do update set ${cols.map((c) => `${c} = excluded.${c}`).join(", ")}`
                : "";
            out.push(
              ...(await db.asUser<Row>(
                userId,
                `insert into ${this.table} (${cols.join(",")}) values (${cols.map((_, i) => `$${i + 1}`).join(",")})${conflict} returning *`,
                cols.map((c) => row[c])
              ))
            );
          }
        } else {
          const set =
            this.verb === "update"
              ? Object.entries(this.rows[0]!).map(([c, v]) => `${c} = ${this.p(v)}`).join(", ")
              : "";
          const where = this.where.length ? ` where ${this.where.join(" and ")}` : "";
          const sql =
            this.verb === "select"
              ? `select * from ${this.table}${where}${this.orders.length ? ` order by ${this.orders.join(",")}` : ""}${this.tail}`
              : this.verb === "update"
                ? `update ${this.table} set ${set}${where} returning *`
                : `delete from ${this.table}${where} returning *`;
          out.push(...(await db.asUser<Row>(userId, sql, this.params)));
        }
      } catch (e) {
        return { data: null, error: { message: (e as Error).message } };
      }
      // Dates come back as JS Dates here but as strings through PostgREST.
      const data = out.map((r) =>
        Object.fromEntries(
          Object.entries(r).map(([k, v]) => [
            k,
            !(v instanceof Date) ? v : k.endsWith("_at") ? v.toISOString() : ymd(v),
          ])
        )
      );
      if (this.one) {
        if (!data.length && this.one === "single") return { data: null, error: { message: "no rows" } };
        return { data: data[0] ?? null, error: null };
      }
      return { data, error: null };
    }
    then<A, B>(
      ok?: ((v: { data: unknown; error: { message: string } | null }) => A | PromiseLike<A>) | null,
      no?: ((e: unknown) => B | PromiseLike<B>) | null
    ) {
      return this.run().then(ok, no);
    }
  }
  return {
    rpc: rpcClientAs(db, userId).rpc,
    from: (table: string) => new Query(table),
  } as unknown as SupabaseClient;
}

/** pg parses `date` as local midnight, PGlite as UTC midnight; noon-shifting suits both. */
function ymd(d: Date): string {
  const utcMidnight = d.getUTCHours() === 0;
  const parts = utcMidnight
    ? [d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()]
    : [d.getFullYear(), d.getMonth() + 1, d.getDate()];
  return parts.map((n) => String(n).padStart(2, "0")).join("-");
}

let db: TestDb;
let user: string;
let sb: SupabaseClient;
let account: string;
let category: string;

beforeAll(async () => {
  db = await createTestDb();
}, 120_000);
afterAll(async () => {
  await db?.close();
});
beforeEach(async () => {
  user = await createUser(db);
  sb = clientAs(db, user);
  account = await newAccount(db, user, 100);
  category = (
    await db.query<{ id: string }>(
      "insert into income_categories (user_id, name, slug) values ($1, 'Content Creation', 'cc') returning id",
      [user]
    )
  )[0]!.id;
});

/** A deposit already in the app, as the backfill linked them. */
const oldDeposit = (amount: number) =>
  applyTransaction(sb, {
    userId: user,
    accountId: account,
    amount,
    kind: "deposit",
    occurredAt: "2026-12-23T01:00:00Z",
    incomeCategoryId: category,
  });
const pay = (amount: number) => ({ receivedOn: "2026-12-23", amount, accountId: account, incomeCategoryId: category });

describe("jobs", () => {
  it("saves every field, and a stage change leaves the rest alone", async () => {
    const id = await createContentJob(sb, user, {
      name: "  Sample brand ",
      platforms: ["tiktok", "insta_story"],
      fee: 180,
      currency: "USD",
      postingOn: "2026-12-28",
      notes: "45 to 60 seconds",
      videos: [{ name: "a", status: "done", videoOn: "2026-12-01", publicOn: null }],
    });
    await updateContentJob(sb, user, id, { stage: "filmed" });
    const { jobs } = await loadContentBundle(sb, user);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({
      name: "Sample brand",
      stage: "filmed",
      platforms: ["tiktok", "insta_story"],
      fee: 180,
      currency: "USD",
      postingOn: "2026-12-28",
      notes: "45 to 60 seconds",
      videos: [{ name: "a", status: "done", videoOn: "2026-12-01", publicOn: null }],
    });
  });

  it("replaces the video list, keeping ids of videos that stay", async () => {
    const v = (name: string, id?: string) => ({ id, name, status: "todo" as const, videoOn: null, publicOn: null });
    const id = await createContentJob(sb, user, { name: "x", videos: [v("a"), v("b")] });
    const before = (await loadContentBundle(sb, user)).jobs[0]!.videos;
    await updateContentJob(sb, user, id, { videos: [v("c"), v("b2", before[1]!.id)] });
    const after = (await loadContentBundle(sb, user)).jobs[0]!.videos;
    expect(after.map((x) => x.name)).toEqual(["c", "b2"]);
    expect(after[1]!.id).toBe(before[1]!.id);
  });

  it("rejects bad input", async () => {
    await expect(createContentJob(sb, user, { name: " " })).rejects.toThrow("Enter a name");
    await expect(createContentJob(sb, user, { name: "x", postingOn: "2026-02-31" })).rejects.toThrow("YYYY-MM-DD");
    await expect(createContentJob(sb, user, { name: "x", fee: -1 })).rejects.toThrow("0 or more");
  });

  it("is private to its owner", async () => {
    const id = await createContentJob(sb, user, { name: "mine" });
    const mallory = await createUser(db);
    expect(await db.asUser(mallory, "select id from content_jobs")).toEqual([]);
    await expect(updateContentJob(clientAs(db, mallory), mallory, id, { name: "hacked" })).rejects.toThrow("Not found");
    await expect(
      db.asUser(mallory, "insert into content_jobs (user_id, name) values ($1, 'x')", [user])
    ).rejects.toThrow(/row-level security/);
  });
});

describe("payouts", () => {
  it("adds one deposit for several jobs, and deleting the payout reverses it", async () => {
    const a = await createContentJob(sb, user, { name: "wk1", fee: 100, stage: "done" });
    const b = await createContentJob(sb, user, { name: "wk2", fee: 150, stage: "done" });
    await createContentPayout(sb, user, {
      jobIds: [a, b],
      receivedOn: "2026-12-23",
      amount: 250,
      accountId: account,
      incomeCategoryId: category,
    });
    expect(await balanceOf(db, "user_savings_accounts", account)).toBe(350);
    const bundle = await loadContentBundle(sb, user);
    expect(bundle.payouts).toMatchObject([{ amount: 250, receivedOn: "2026-12-23", createdDeposit: true }]);
    expect(bundle.jobs.every((j) => j.payoutId === bundle.payouts[0]!.id)).toBe(true);

    await expect(deleteContentJob(sb, user, a)).rejects.toThrow("has a payout");
    await expect(
      createContentPayout(sb, user, { jobIds: [a], receivedOn: "2026-12-23", amount: 1, accountId: account, incomeCategoryId: category })
    ).rejects.toThrow("already has a payout");
    expect(await balanceOf(db, "user_savings_accounts", account)).toBe(350);

    await deleteContentPayout(sb, user, bundle.payouts[0]!.id);
    expect(await balanceOf(db, "user_savings_accounts", account)).toBe(100);
    expect((await loadContentBundle(sb, user)).jobs.map((j) => j.payoutId)).toEqual([null, null]);
  });

  it("keeps the deposit when a backfilled payout is unlinked", async () => {
    const tx = await oldDeposit(250);
    const id = await createContentJob(sb, user, { name: "Nov", fee: 250, stage: "done", received: true });
    const [payout] = await db.query<{ id: string }>(
      `insert into content_payouts (user_id, received_on, amount, created_deposit, savings_transaction_id)
       values ($1, '2026-12-23', 250, false, $2) returning id`,
      [user, tx.id]
    );
    await db.query("update content_jobs set payout_id = $1 where id = $2", [payout!.id, id]);
    await deleteContentPayout(sb, user, payout!.id);
    expect(await balanceOf(db, "user_savings_accounts", account)).toBe(350);
    expect((await loadContentBundle(sb, user)).jobs[0]).toMatchObject({ payoutId: null, received: false });
  });

  it("refuses barter jobs, jobs already marked paid, other people's jobs and accounts, and moves no money", async () => {
    const barter = await createContentJob(sb, user, { name: "b", payType: "barter" });
    const old = await createContentJob(sb, user, { name: "old", fee: 10, stage: "done", received: true });
    await expect(createContentPayout(sb, user, { jobIds: [barter], ...pay(10) })).rejects.toThrow("barter");
    await expect(createContentPayout(sb, user, { jobIds: [old], ...pay(10) })).rejects.toThrow("already marked as paid");
    const mallory = await createUser(db);
    const msb = clientAs(db, mallory);
    await expect(createContentPayout(msb, mallory, { jobIds: [barter], ...pay(10) })).rejects.toThrow("Job not found");
    const own = await createContentJob(msb, mallory, { name: "m", fee: 10 });
    await expect(createContentPayout(msb, mallory, { jobIds: [own], ...pay(10) })).rejects.toThrow("Pick the account");
    expect(await balanceOf(db, "user_savings_accounts", account)).toBe(100);
  });
});

describe("commission", () => {
  const weeks = async () => (await loadContentBundle(sb, user)).commissions;

  it("logs a week from any day in it, once", async () => {
    await saveCommissionWeek(sb, user, null, { weekStart: "2026-12-13", amount: 27.43 });
    expect(await weeks()).toMatchObject([{ weekStart: "2026-12-07", amount: 27.43, receivedOn: null }]);
    await expect(saveCommissionWeek(sb, user, null, { weekStart: "2026-12-08", amount: 1 })).rejects.toThrow("already logged");
    await expect(saveCommissionWeek(sb, user, null, { weekStart: "2026-12-14", amount: 0 })).rejects.toThrow("above 0");
  });

  it("adds a deposit when paid, locks the amount, and undo removes the deposit", async () => {
    await saveCommissionWeek(sb, user, null, { weekStart: "2026-12-07", amount: 27.43 });
    const id = (await weeks())[0]!.id;
    await payCommissionWeeks(sb, user, { weekIds: [id], receivedOn: "2026-12-23", amount: 27.43, accountId: account, incomeCategoryId: category });
    expect(await balanceOf(db, "user_savings_accounts", account)).toBe(127.43);
    expect((await weeks())[0]).toMatchObject({ receivedOn: "2026-12-23", createdDeposit: true });
    await expect(saveCommissionWeek(sb, user, id, { amount: 30 })).rejects.toThrow("Undo");
    await expect(deleteCommissionWeek(sb, user, id)).rejects.toThrow("Undo");
    await saveCommissionWeek(sb, user, id, { note: "ok" });
    await undoCommissionPayment(sb, user, id);
    expect(await balanceOf(db, "user_savings_accounts", account)).toBe(100);
    expect((await weeks())[0]).toMatchObject({ receivedOn: null, savingsTransactionId: null, note: "ok" });
    await deleteCommissionWeek(sb, user, id);
    expect(await weeks()).toEqual([]);
  });

  it("logs a paid week with its deposit, or neither if the deposit fails", async () => {
    const { amount, ...deposit } = pay(12.34);
    const week = { weekStart: "2026-12-14", amount };
    await expect(logCommissionWeek(sb, user, { ...week, deposit: { ...deposit, accountId: "" } })).rejects.toThrow("Pick the account");
    expect(await weeks()).toEqual([]);
    expect(await balanceOf(db, "user_savings_accounts", account)).toBe(100);

    await logCommissionWeek(sb, user, { ...week, deposit });
    expect(await weeks()).toMatchObject([{ amount: 12.34, receivedOn: "2026-12-23", createdDeposit: true }]);
    expect(await balanceOf(db, "user_savings_accounts", account)).toBe(112.34);
    await expect(logCommissionWeek(sb, user, { ...week, deposit })).rejects.toThrow("already logged");
    expect(await balanceOf(db, "user_savings_accounts", account)).toBe(112.34);

    await logCommissionWeek(sb, user, { weekStart: "2026-12-21", amount: 5 });
    expect((await weeks()).find((w) => w.weekStart === "2026-12-21")).toMatchObject({ receivedOn: null });
    expect(await balanceOf(db, "user_savings_accounts", account)).toBe(112.34);
  });

  it("adds one deposit for several weeks, and undoing one undoes them all", async () => {
    for (const [weekStart, amount] of [["2026-06-22", 2.58], ["2026-06-29", 0.76]] as const) {
      await saveCommissionWeek(sb, user, null, { weekStart, amount });
    }
    const ids = (await weeks()).map((w) => w.id);
    await payCommissionWeeks(sb, user, { weekIds: ids, ...pay(3.34) });
    expect(await balanceOf(db, "user_savings_accounts", account)).toBe(103.34);
    await expect(payCommissionWeeks(sb, user, { weekIds: ids, ...pay(3.34) })).rejects.toThrow("already has a deposit");
    await undoCommissionPayment(sb, user, ids[0]!);
    expect((await weeks()).map((w) => w.receivedOn)).toEqual([null, null]);
    expect(await balanceOf(db, "user_savings_accounts", account)).toBe(100);
  });

  it("keeps the deposit when a backfilled week is undone", async () => {
    const tx = await oldDeposit(5);
    await saveCommissionWeek(sb, user, null, { weekStart: "2026-06-22", amount: 5 });
    const id = (await weeks())[0]!.id;
    await db.query(
      "update content_commissions set received_on = '2026-07-08', savings_transaction_id = $1 where id = $2",
      [tx.id, id]
    );
    await undoCommissionPayment(sb, user, id);
    expect((await weeks())[0]).toMatchObject({ receivedOn: null, savingsTransactionId: null });
    expect(await balanceOf(db, "user_savings_accounts", account)).toBe(105);
  });

  it("is private to its owner", async () => {
    await saveCommissionWeek(sb, user, null, { weekStart: "2026-12-07", amount: 5 });
    const id = (await weeks())[0]!.id;
    const mallory = await createUser(db);
    const msb = clientAs(db, mallory);
    expect((await loadContentBundle(msb, mallory)).commissions).toEqual([]);
    await expect(undoCommissionPayment(msb, mallory, id)).rejects.toThrow("Not found");
    await expect(payCommissionWeeks(msb, mallory, { weekIds: [id], ...pay(5) })).rejects.toThrow("Week not found");
  });
});

describe("brand", () => {
  it("defaults to empty, is trimmed, and is left alone by other edits", async () => {
    const id = await createContentJob(sb, user, { name: "wk1" });
    const brand = async () => (await loadContentBundle(sb, user)).jobs[0]!.brand;
    expect(await brand()).toBe("");
    await updateContentJob(sb, user, id, { brand: "  Sample brand " });
    await updateContentJob(sb, user, id, { stage: "done" });
    expect(await brand()).toBe("Sample brand");
  });
});
