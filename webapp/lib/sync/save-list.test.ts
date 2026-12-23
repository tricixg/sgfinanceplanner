import { describe, expect, it } from "vitest";
import { createFakeSupabase } from "@/lib/test-utils/fake-supabase";
import {
  saveBnplPlans,
  saveRecurringInvestments,
  saveRecurringSubscriptions,
} from "@/lib/recurring/load";
import { saveIlpPolicies, saveInsurancePolicies } from "@/lib/profile/load";
import { saveBenefits } from "@/lib/benefits/load";
import { saveFundsConfig } from "@/lib/funds/save";
import { saveOtherLoans } from "@/lib/other-loans/load";
import { saveIncomeCategories } from "@/lib/income/load";
import { SaveError } from "@/lib/sync/save-error";

const USER = "u1";
const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const OTHER_USERS = "33333333-3333-4333-8333-333333333333";
const GONE = "44444444-4444-4444-8444-444444444444";

type Fake = ReturnType<typeof createFakeSupabase>;
type Save = (f: Fake, items: never[], deletedIds?: unknown) => Promise<unknown>;

const LISTS: { table: string; save: Save }[] = [
  { table: "recurring_subscriptions", save: (f, i, d) => saveRecurringSubscriptions(f.client, USER, i, d) },
  { table: "recurring_investments", save: (f, i, d) => saveRecurringInvestments(f.client, USER, i, d) },
  { table: "bnpl_plans", save: (f, i, d) => saveBnplPlans(f.client, USER, i, d) },
  { table: "insurance_policies", save: (f, i, d) => saveInsurancePolicies(f.client, USER, i, d) },
  { table: "ilp_policies", save: (f, i, d) => saveIlpPolicies(f.client, USER, i, d) },
  { table: "benefits", save: (f, i, d) => saveBenefits(f.client, USER, i, d) },
  { table: "investment_funds", save: (f, i, d) => saveFundsConfig(f.client, USER, i, d) },
  { table: "other_loans", save: (f, i, d) => saveOtherLoans(f.client, USER, i, d) },
  { table: "income_categories", save: (f, i, d) => saveIncomeCategories(f.client, USER, i, d) },
];

const row = (id: string, user = USER) => ({
  id,
  user_id: user,
  name: `Row ${id[0]}`,
  slug: `custom-${id[0]}`,
  loan_type: "personal",
  fund_id: "fund",
});
const item = (id?: string) =>
  ({ id, name: "Edited", slug: id ? `custom-${id[0]}` : undefined, loanType: "personal", fundId: "fund" }) as never;

describe.each(LISTS)("list save: $table", ({ table, save }) => {
  const fake = (failOn?: Parameters<typeof createFakeSupabase>[1]) =>
    createFakeSupabase({ [table]: [row(A), row(B), row(OTHER_USERS, "u2")] }, failOn);
  // Ids of the seeded rows still present (income categories also seeds system rows).
  const left = (f: Fake) =>
    f.table(table).map((r) => r.id).filter((id) => [A, B, OTHER_USERS].includes(String(id)));

  it("an empty list deletes nothing", async () => {
    const f = fake();
    await save(f, []);
    expect(left(f)).toEqual([A, B, OTHER_USERS]);
  });

  it("a row missing from the list is kept", async () => {
    const f = fake();
    await save(f, [item(A)]);
    expect(left(f)).toEqual([A, B, OTHER_USERS]);
    expect(f.table(table).find((r) => r.id === B)?.name).toBe("Row 2");
  });

  it("deletes only the user's rows listed in deletedIds", async () => {
    const f = fake();
    await save(f, [item(A)], [B, OTHER_USERS]);
    expect(left(f)).toEqual([A, OTHER_USERS]);
  });

  it("keeps a row that is both listed and in deletedIds", async () => {
    const f = fake();
    await save(f, [item(A)], [A]);
    expect(left(f)).toEqual([A, B, OTHER_USERS]);
  });

  it("refuses a stale list with 409 before writing", async () => {
    const f = fake();
    const err = await save(f, [item(A), item(GONE)], [B]).then(() => null, (e: SaveError) => e);
    expect(err).toBeInstanceOf(SaveError);
    expect(err?.status).toBe(409);
    expect(left(f)).toEqual([A, B, OTHER_USERS]);
    expect(f.table(table).find((r) => r.id === A)?.name).toBe("Row 1");
  });

  it.each(["select", "update", "insert", "delete"] as const)("reports a failed %s", async (kind) => {
    const f = fake({ failOn: (op) => (op.table === table && op.kind === kind ? "db down" : null) });
    await expect(save(f, [item(A), item()], [B])).rejects.toThrow("db down");
  });
});

describe("rows with history", () => {
  const cases = [
    { table: "investment_funds", child: "fund_transactions", col: "fund_id", save: LISTS[6].save, msg: "hide it" },
    { table: "benefits", child: "benefit_claims", col: "benefit_id", save: LISTS[5].save, msg: "archive it" },
  ];
  it.each(cases)("$table can't be deleted while $child exist", async ({ table, child, col, save, msg }) => {
    const f = createFakeSupabase({ [table]: [row(A), row(B)], [child]: [{ id: "h", [col]: B, user_id: USER }] });
    await expect(save(f, [item(A)], [B])).rejects.toThrow(msg);
    expect(f.table(table)).toHaveLength(2);
    // Refused before any write, so the edit to A was not half-applied.
    expect(f.table(table)[0].name).toBe("Row 1");
  });
});
