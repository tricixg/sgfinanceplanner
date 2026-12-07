import { describe, expect, it } from "vitest";
import { createFakeSupabase } from "@/lib/test-utils/fake-supabase";
import { mergeFinanceProfile, saveFinanceProfile } from "./load";

describe("mergeFinanceProfile", () => {
  const current = {
    monthlySal: 6500,
    salaryCreditDay: 25,
    oa: 50000,
    sa: 10000,
    ma: 8000,
    moo: 20000,
    margin: 0,
    cash: 0,
    ccDebt: 0,
    cashflowStartYm: "2026-05",
  };

  it("updates only salary without zeroing CPF", () => {
    const merged = mergeFinanceProfile(current, { monthlySal: 7000 });
    expect(merged.monthlySal).toBe(7000);
    expect(merged.oa).toBe(50000);
  });

  it("updates only oa without zeroing salary", () => {
    const merged = mergeFinanceProfile(current, { oa: 60000 });
    expect(merged.oa).toBe(60000);
    expect(merged.monthlySal).toBe(6500);
  });
});

describe("saveFinanceProfile", () => {
  const USER = "u1";
  // Raw planner JSON as stored: no applicationYm, no defaults filled in.
  const rawBto = { flatType: "4-room", price: 450000 };
  const rawMiles = { earnOn: true };
  const seed = () => ({
    user_finance_profile: [
      {
        user_id: USER,
        monthly_sal: 6500,
        salary_credit_day: 25,
        oa: 50000,
        sa: 10000,
        ma: 8000,
        bto_planner: structuredClone(rawBto),
        miles_planner: structuredClone(rawMiles),
      },
    ],
  });
  const row = (f: ReturnType<typeof createFakeSupabase>) => f.table("user_finance_profile")[0];
  const writes = (f: ReturnType<typeof createFakeSupabase>) =>
    f.ops.filter((o) => o.kind !== "select" && o.table === "user_finance_profile");

  it("saving { oa } leaves bto_planner and miles_planner exactly as stored", async () => {
    const f = createFakeSupabase(seed());
    await saveFinanceProfile(f.client, USER, { oa: 1 });

    expect(row(f).oa).toBe(1);
    expect(row(f).bto_planner).toEqual(rawBto);
    expect(row(f).miles_planner).toEqual(rawMiles);
    expect(f.table("user_finance_profile")).toHaveLength(1);

    const [w] = writes(f);
    expect(w.kind).toBe("update");
    expect(Object.keys(w.payload as object).sort()).toEqual(["oa", "updated_at"]);
  });

  it("a CPF-only save does not touch unrelated scalar columns", async () => {
    const f = createFakeSupabase(seed());
    await saveFinanceProfile(f.client, USER, { oa: 1, sa: 2, ma: 3 });
    expect(row(f)).toMatchObject({ oa: 1, sa: 2, ma: 3, monthly_sal: 6500 });
    expect(row(f)).not.toHaveProperty("cash");
    expect(row(f)).not.toHaveProperty("cashflow_start_ym");
  });

  it("a save that includes btoPlanner still writes it (normalised)", async () => {
    const f = createFakeSupabase(seed());
    await saveFinanceProfile(f.client, USER, {
      btoPlanner: { ...rawBto, applicationYm: "2027-03" } as never,
    });
    const bto = row(f).bto_planner as Record<string, unknown>;
    expect(bto.applicationYm).toBe("2027-03");
    expect(bto.price).toBe(450000);
    expect(row(f).miles_planner).toEqual(rawMiles);
  });

  it("a save that includes milesPlanner writes it and leaves bto_planner alone", async () => {
    const f = createFakeSupabase(seed());
    const miles = { targetTier: 2, trip: "oneWay" as const, earnOn: false, earnPerMonth: {} };
    await saveFinanceProfile(f.client, USER, { milesPlanner: miles });
    expect(row(f).miles_planner).toEqual(miles);
    expect(row(f).bto_planner).toEqual(rawBto);
  });

  it("first save creates the row with empty planner JSON unless the patch sets it", async () => {
    const f = createFakeSupabase({ user_finance_profile: [] });
    await saveFinanceProfile(f.client, USER, { oa: 5 });
    expect(f.table("user_finance_profile")).toHaveLength(1);
    expect(row(f)).toMatchObject({ user_id: USER, oa: 5, bto_planner: {}, miles_planner: {} });
  });

  it("rejects an implausible date of birth without writing", async () => {
    const f = createFakeSupabase(seed());
    await expect(saveFinanceProfile(f.client, USER, { dateOfBirth: "2999-01-01" })).rejects.toThrow(
      "Invalid date of birth"
    );
    expect(writes(f)).toHaveLength(0);
  });
});
