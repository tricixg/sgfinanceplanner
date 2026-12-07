"use client";

import { useMemo } from "react";
import { useCardStatements } from "@/hooks/useCardStatements";
import { useCashflowAnalytics } from "@/hooks/useCashflowAnalytics";
import { usePageSavings } from "@/hooks/usePageSavings";
import { monthYear, summariseFlows } from "@/lib/dashboard/cashflow";
import { monthlyInvestContributionWithIlp, wealthSummary } from "@/lib/finance";
import { addMonthsYm } from "@/lib/finance/calendar";
import type { SpendingInput, WealthInput } from "@/lib/fire/snapshot";
import type { DashboardState } from "@/lib/types";

/** Complete months averaged for "current spending" — a year smooths out annual bills. */
export const FIRE_SPENDING_MONTHS = 12;

/**
 * Everything the FIRE planner reads from the rest of the app, using the same sources as the
 * Financial Health page so the figures agree: net worth from `wealthSummary` (personal position,
 * joint pools excluded, card balances from open statement cycles), spending and income from the
 * cashflow analytics endpoints, and monthly investing from the Budget.
 */
export function useFireData(state: DashboardState, userId: string | undefined, todayYmd: string) {
  const enabled = Boolean(userId);
  const currentYm = todayYmd.slice(0, 7);
  const { savingsTotals, savingsApi, accountsApi } = usePageSavings(userId, state);
  const { bundle: cardBundle, loadError: cardsError, reload: reloadCards } = useCardStatements(enabled);

  const personalSavings = useMemo(
    () =>
      savingsTotals
        ? { ...savingsTotals, jointCash: 0, jointNetWorthCash: 0, jointSavingsCash: 0, jointMonthlySave: 0 }
        : null,
    [savingsTotals]
  );

  const wealth: WealthInput = useMemo(() => {
    const w = wealthSummary(state, personalSavings, cardBundle.openCycles);
    return {
      port: w.port,
      fundsVal: w.fundsVal,
      ilpSpendable: w.ilpSpendable,
      ilpLocked: w.ilpLocked,
      cash: w.cash,
      liab: w.liab,
      cpf: w.cpf,
    };
  }, [state, personalSavings, cardBundle.openCycles]);

  const months = useMemo(
    () => Array.from({ length: FIRE_SPENDING_MONTHS }, (_, i) => addMonthsYm(currentYm, -(FIRE_SPENDING_MONTHS - i))),
    [currentYm]
  );
  const { flows, loading: flowsLoading, error: flowsError, reload: reloadFlows } = useCashflowAnalytics(
    enabled,
    currentYm,
    months[0]!
  );

  const spending: SpendingInput | null = useMemo(() => {
    if (!enabled || flowsLoading || flowsError) return null;
    const summary = summariseFlows(flows, months);
    const n = summary.activeMonths;
    if (n === 0) return { monthlyAvg: 0, monthlyIncomeAvg: 0, savingsRate: null, activeMonths: 0, byCategory: [], periodLabel: "" };
    const active = months.filter((ym) => {
      const f = flows.get(ym);
      return f != null && (f.income > 0 || f.spending > 0);
    });
    return {
      monthlyAvg: summary.spending / n,
      monthlyIncomeAvg: summary.income / n,
      savingsRate: summary.savingsRate,
      activeMonths: n,
      byCategory: summary.spendingByCategory.map((c) => ({ id: c.id, label: c.label, monthly: c.amount / n })),
      periodLabel:
        active.length > 0
          ? `${monthYear(active[0]!)} – ${monthYear(active[active.length - 1]!)} (${n} ${n === 1 ? "month" : "months"})`
          : "",
    };
  }, [enabled, flows, flowsLoading, flowsError, months]);

  const budgetMonthlyInvest = useMemo(() => monthlyInvestContributionWithIlp(state), [state]);

  const savingsLoading =
    enabled && ((accountsApi.configured && accountsApi.loading) || (savingsApi.configured && savingsApi.loading && !savingsApi.hasLoaded));

  return {
    wealth,
    spending,
    budgetMonthlyInvest,
    loading: enabled && (flowsLoading || savingsLoading),
    errors: {
      cards: cardsError,
      flows: flowsError,
    },
    reload: () => {
      void reloadCards();
      void reloadFlows();
    },
  };
}
