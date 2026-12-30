"use client";

import { useCallback } from "react";
import { MonthCompareChart, type MonthCompareData } from "@/components/cashflow/MonthCompareChart";
import type { DomainEventName } from "@/lib/events/domain-events";
import { fetchJson } from "@/lib/fetch-json";
import { buildCategoryColors, incomeFixedColors } from "@/lib/finance/category-colors";
import type { IncomeAnalyticsBundle } from "@/lib/income/analytics";

type Props = {
  includeReimbursements: boolean;
};

type IncomeMonths = { all: IncomeAnalyticsBundle; trueIncome: IncomeAnalyticsBundle };

/** Cards are included because card cashback counts as income. */
const EVENTS: DomainEventName[] = ["savings:changed", "accounts:changed", "cards:changed"];

async function fetchMonths(ym: string): Promise<IncomeMonths> {
  const qs = new URLSearchParams({ throughYm: ym, months: "2" });
  const { res, data } = await fetchJson<{
    analytics?: IncomeAnalyticsBundle;
    analyticsTrueIncome?: IncomeAnalyticsBundle;
    error?: string;
  }>(`/api/income/analytics?${qs}`, { credentials: "include" });
  if (!res.ok) throw new Error(data.error ?? "Failed to load income");
  if (!data.analytics || !data.analyticsTrueIncome) throw new Error("No analytics returned");
  return { all: data.analytics, trueIncome: data.analyticsTrueIncome };
}

/** One month's income per category against the month before. */
export function IncomeMonthCompareChart({ includeReimbursements }: Props) {
  // Each response holds both versions, so the reimbursements tick box needs no refetch.
  const select = useCallback(
    (months: IncomeMonths): MonthCompareData => {
      const a = includeReimbursements ? months.all : months.trueIncome;
      return {
        monthly: a.monthly,
        colorFor: buildCategoryColors(a.categoryOrder, incomeFixedColors(a.categorySlugs)),
      };
    },
    [includeReimbursements]
  );

  return (
    <MonthCompareChart
      title="Income by category"
      noun="income"
      logName="IncomeMonthCompareChart"
      fetchMonths={fetchMonths}
      select={select}
      events={EVENTS}
    />
  );
}
