"use client";

import { DomainPage } from "@/components/app/DomainPage";
import { TabBudgetSavings, budgetOpeningUrls } from "@/components/tabs/TabBudgetSavings";
import { useAppSession } from "@/contexts/AppSessionContext";
import { useAppData } from "@/hooks/useAppData";
import { useEarlyFetches } from "@/hooks/useEarlyFetches";
import { usePageSavings } from "@/hooks/usePageSavings";
import { currentYm } from "@/lib/finance/helpers";

function BudgetContent({
  state,
  setState,
}: {
  state: Parameters<typeof TabBudgetSavings>[0]["state"];
  setState: Parameters<typeof TabBudgetSavings>[0]["setState"];
}) {
  const user = useAppSession();
  const { savingsTotals } = usePageSavings(user?.id, state);
  return (
    <TabBudgetSavings state={state} setState={setState} savings={savingsTotals} />
  );
}

export function BudgetRoute() {
  const user = useAppSession();
  const { loading } = useAppData();
  // Spending so far and the recurring floors don't depend on the core data, so they start
  // alongside it rather than after the page renders (PERF-05).
  useEarlyFetches(budgetOpeningUrls(currentYm()), Boolean(user) && loading);

  return (
    <DomainPage>
      {({ state, setState, loading }) =>
        loading ? (
          <p className="loading">Loading your financial data…</p>
        ) : (
          <BudgetContent state={state} setState={setState} />
        )
      }
    </DomainPage>
  );
}
