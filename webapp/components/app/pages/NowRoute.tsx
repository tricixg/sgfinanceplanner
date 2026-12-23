"use client";

import { DomainPage } from "@/components/app/DomainPage";
import { TabNow, nowAdditiveIncomeUrl } from "@/components/tabs/TabNow";
import { useAppSession } from "@/contexts/AppSessionContext";
import { useAppData } from "@/hooks/useAppData";
import { useEarlyFetches } from "@/hooks/useEarlyFetches";
import { usePageSavings } from "@/hooks/usePageSavings";
import { currentYm } from "@/lib/finance/helpers";

function NowContent({
  state,
  setState,
}: {
  state: Parameters<typeof TabNow>[0]["state"];
  setState: Parameters<typeof TabNow>[0]["setState"];
}) {
  const user = useAppSession();
  const { savingsTotals } = usePageSavings(user?.id, state);

  return (
    <TabNow
      state={state}
      setState={setState}
      savings={savingsTotals}
      authEnabled={Boolean(user)}
    />
  );
}

export function NowRoute() {
  const user = useAppSession();
  const { loading } = useAppData();
  // The tab always opens on the current month, so its extra-income request can start now,
  // alongside the core data, rather than after the page renders (PERF-03).
  useEarlyFetches([nowAdditiveIncomeUrl(currentYm())], Boolean(user) && loading);

  return (
    <DomainPage>
      {({ state, setState, loading }) =>
        loading ? (
          <p className="loading">Loading your financial data…</p>
        ) : (
          <NowContent state={state} setState={setState} />
        )
      }
    </DomainPage>
  );
}
