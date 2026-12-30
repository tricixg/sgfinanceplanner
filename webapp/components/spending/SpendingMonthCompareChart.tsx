"use client";

import { useCallback } from "react";
import { MonthCompareChart, type MonthCompareData } from "@/components/cashflow/MonthCompareChart";
import type { DomainEventName } from "@/lib/events/domain-events";
import { fetchJson } from "@/lib/fetch-json";
import { buildCategoryColors } from "@/lib/finance/category-colors";
import type { SpendingAnalyticsBundle } from "@/lib/spending/analytics";
import type { SpendingScope } from "@/lib/spending/bucket-spend";

type Props = {
  scope: SpendingScope;
};

const EVENTS: DomainEventName[] = ["expense:changed", "budget:changed", "cards:changed"];

const select = (a: SpendingAnalyticsBundle): MonthCompareData => ({
  monthly: a.monthly,
  colorFor: buildCategoryColors(a.categoryOrder),
});

/** One month's spend per category against the month before. */
export function SpendingMonthCompareChart({ scope }: Props) {
  const fetchMonths = useCallback(
    async (ym: string) => {
      const qs = new URLSearchParams({ throughYm: ym, months: "2", scope });
      const { res, data } = await fetchJson<{ analytics?: SpendingAnalyticsBundle; error?: string }>(
        `/api/spending/analytics?${qs}`,
        { credentials: "include" }
      );
      if (!res.ok) throw new Error(data.error ?? "Failed to load spending");
      if (!data.analytics) throw new Error("No analytics returned");
      return data.analytics;
    },
    [scope]
  );

  return (
    <MonthCompareChart
      title="Spending by category"
      noun="spending"
      logName="SpendingMonthCompareChart"
      fetchMonths={fetchMonths}
      select={select}
      events={EVENTS}
    />
  );
}
