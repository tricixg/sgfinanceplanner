import { describe, expect, it } from "vitest";
import { addAdditiveRowsToMonths } from "@/lib/income/deposits-by-month";

describe("addAdditiveRowsToMonths", () => {
  it("adds deposits into months initialized at zero", () => {
    const result = {
      "2026-05": 0,
      "2026-06": 0,
    };
    addAdditiveRowsToMonths(result, [
      { occurred_at: "2026-05-15T10:00:00Z", amount: 120 },
      { occurred_at: "2026-06-02T08:30:00Z", amount: 80 },
    ]);
    expect(result).toEqual({
      "2026-05": 120,
      "2026-06": 80,
    });
  });

  it("ignores non-positive rows (e.g. negative adjustments)", () => {
    const result = { "2026-05": 0 };
    addAdditiveRowsToMonths(result, [
      { occurred_at: "2026-05-01T00:00:00Z", amount: -30 },
      { occurred_at: "2026-05-02T00:00:00Z", amount: 0 },
      { occurred_at: "2026-05-03T00:00:00Z", amount: 45 },
    ]);
    expect(result["2026-05"]).toBe(45);
  });

  it("ignores reimbursement-linked deposits when excludeReimbursements is set (additive bucket)", () => {
    const result = { "2026-05": 0 };
    addAdditiveRowsToMonths(
      result,
      [
        {
          occurred_at: "2026-05-01T00:00:00Z",
          amount: 500,
          source_record_id: "expense-123",
        },
        { occurred_at: "2026-05-02T00:00:00Z", amount: 80, source_record_id: null },
      ],
      true
    );
    expect(result["2026-05"]).toBe(80);
  });

  it("excludes a reimbursement-linked Communication deposit just like any other linked deposit (no category exception)", () => {
    const result = { "2026-05": 0 };
    addAdditiveRowsToMonths(
      result,
      [
        {
          occurred_at: "2026-05-01T00:00:00Z",
          amount: 500,
          source_record_id: "expense-123",
          income_category_id: "cat-other",
        },
        {
          occurred_at: "2026-05-02T00:00:00Z",
          amount: 165,
          source_record_id: "expense-456",
          income_category_id: "cat-comms",
        },
        {
          occurred_at: "2026-05-03T00:00:00Z",
          amount: 40,
          source_record_id: null,
          income_category_id: "cat-comms",
        },
      ],
      true
    );
    expect(result["2026-05"]).toBe(40);
  });

  it("counts reimbursement-linked deposits by default (baseline bucket)", () => {
    const result = { "2026-05": 0 };
    addAdditiveRowsToMonths(result, [
      {
        occurred_at: "2026-05-01T00:00:00Z",
        amount: 500,
        source_record_id: "expense-123",
      },
      { occurred_at: "2026-05-02T00:00:00Z", amount: 80, source_record_id: null },
    ]);
    expect(result["2026-05"]).toBe(580);
  });
});

// FIN-04: a deposit early on the 1st (Singapore time) is stored as the day
// before in UTC; it must count in the Singapore month it was received.
describe("addAdditiveRowsToMonths uses Singapore months", () => {
  it.each([
    ["00:00 SGT", "2026-07-31T16:00:00Z"],
    ["07:00 SGT", "2026-07-31T23:00:00Z"],
    ["07:59 SGT", "2026-07-31T23:59:00Z"],
    ["08:00 SGT", "2026-08-01T00:00:00Z"],
  ])("a 5,000 deposit at %s on 1 Aug counts in August", (_label, occurred_at) => {
    const result = { "2026-07": 0, "2026-08": 0 };
    addAdditiveRowsToMonths(result, [{ occurred_at, amount: 5000 }]);
    expect(result).toEqual({ "2026-07": 0, "2026-08": 5000 });
  });

  it("keeps a deposit at 23:59 SGT on 31 Jul in July", () => {
    const result = { "2026-07": 0, "2026-08": 0 };
    addAdditiveRowsToMonths(result, [{ occurred_at: "2026-07-31T15:59:00Z", amount: 5000 }]);
    expect(result).toEqual({ "2026-07": 5000, "2026-08": 0 });
  });

  it("buckets card cashback credited on a calendar date by that date", () => {
    const result = { "2026-07": 0, "2026-08": 0 };
    addAdditiveRowsToMonths(result, [{ occurred_at: "2026-08-01", amount: 12 }]);
    expect(result["2026-08"]).toBe(12);
  });
});
