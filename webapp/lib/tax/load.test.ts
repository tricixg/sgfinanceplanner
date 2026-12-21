import { describe, expect, it } from "vitest";
import { parseTaxAssessmentInput } from "@/lib/tax/load";

describe("parseTaxAssessmentInput", () => {
  it("cleans a payload and renumbers instalments in month order", () => {
    const r = parseTaxAssessmentInput({
      yearOfAssessment: "2026",
      incomeLines: [{ label: " Employment ", amount: "53805" }, { label: "", amount: 0 }],
      deductionLines: [{ group: "weird", label: "Earned Income", amount: 1000 }],
      taxPayable: 689.374,
      deductionDay: 6,
      paymentMethod: "giro",
      instalments: [
        { id: "b", dueMonth: "2026-06", amount: 57.45 },
        { dueMonth: "2026-05", amount: 57.45 },
      ],
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.incomeLines).toEqual([{ label: "Employment", amount: 53805 }]);
    expect(r.value.deductionLines[0].group).toBe("relief");
    expect(r.value.taxPayable).toBe(689.37);
    expect(r.value.instalments).toEqual([
      { id: undefined, seq: 1, dueMonth: "2026-05", amount: 57.45 },
      { id: "b", seq: 2, dueMonth: "2026-06", amount: 57.45 },
    ]);
  });

  it("rejects bad years, days and months", () => {
    expect(parseTaxAssessmentInput({ yearOfAssessment: 26 }).ok).toBe(false);
    expect(parseTaxAssessmentInput({ yearOfAssessment: 2026, deductionDay: 40 }).ok).toBe(false);
    expect(
      parseTaxAssessmentInput({ yearOfAssessment: 2026, instalments: [{ dueMonth: "May", amount: 1 }] }).ok
    ).toBe(false);
  });
});
