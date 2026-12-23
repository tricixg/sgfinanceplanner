"use client";

import { useContext, useEffect, useRef } from "react";
import { DomainPage } from "@/components/app/DomainPage";
import { TabCashAccounts } from "@/components/tabs/TabCashAccounts";
import { useAppSession } from "@/contexts/AppSessionContext";
import { useAppData } from "@/hooks/useAppData";
import { usePageSavings } from "@/hooks/usePageSavings";
import { useCardStatements } from "@/hooks/useCardStatements";
import { LoadErrorCallout } from "@/components/app/LoadErrorCallout";
import { AccountsContext } from "@/contexts/app-data-contexts";

function CashAccountsContent({
  state,
  setState,
  cardStatementsBundle,
  cardStatementsLoading,
  accountsCachedOnEnter,
}: {
  state: Parameters<typeof TabCashAccounts>[0]["state"];
  setState: Parameters<typeof TabCashAccounts>[0]["setState"];
  cardStatementsBundle: ReturnType<typeof useCardStatements>["bundle"];
  cardStatementsLoading: boolean;
  /** Accounts were already loaded (by an earlier page) when this route was entered. */
  accountsCachedOnEnter: boolean;
}) {
  const user = useAppSession();
  const { savingsTotals, savingsApi, accountsApi, fundsApi } = usePageSavings(user?.id, state);
  const { netWorthHistory, appendNetWorthSnapshot } = useAppData();

  // Refresh once when entering the page, but only if the accounts were already cached from
  // an earlier page (so they may be stale). On a first visit the provider starts loading them
  // on route entry, alongside the core data, and that load is fresh: refreshing it again once
  // this content mounts would fetch /api/accounts twice (PERF-07). So "cached" is decided at
  // route entry, not here, because by the time this mounts that first load has often landed.
  // Depend on the *stable* members (reload is a useCallback) — not the whole accountsApi
  // object, which is a fresh identity every render.
  const { reload: reloadAccounts } = accountsApi;
  const refreshedOnEnterRef = useRef(false);
  useEffect(() => {
    if (!user?.id || refreshedOnEnterRef.current) return;
    refreshedOnEnterRef.current = true;
    if (!accountsCachedOnEnter) return;
    console.info("[CashAccountsRoute] refresh accounts on tab enter");
    void reloadAccounts();
  }, [user?.id, reloadAccounts, accountsCachedOnEnter]);

  return (
    <TabCashAccounts
      state={state}
      setState={setState}
      savings={savingsTotals}
      accountsApi={
        accountsApi.configured
          ? {
              accounts: accountsApi.accounts,
              totals: accountsApi.totals,
              saveAccounts: accountsApi.saveAccounts,
              recordAccountTransaction: accountsApi.recordAccountTransaction,
              reload: accountsApi.reload,
            }
          : undefined
      }
      savingsGoals={savingsApi.configured ? savingsApi.bundle.goals : undefined}
      netWorthApi={{ history: netWorthHistory, appendSnapshot: appendNetWorthSnapshot }}
      openCycles={cardStatementsBundle.openCycles}
      snapshotInputs={{
        accountsLoaded:
          accountsApi.configured &&
          !accountsApi.loading &&
          !accountsApi.loadError &&
          accountsApi.totals != null,
        fundsLoaded: fundsApi.configured && !fundsApi.loading,
        // A failed statements load resets the bundle to configured:false.
        cardStatementsLoaded: cardStatementsBundle.configured && !cardStatementsLoading,
      }}
    />
  );
}

export function CashAccountsRoute() {
  const user = useAppSession();
  // Read at route entry, before the provider's route-entry load of the accounts can finish.
  const accountsCachedOnEnter = useRef(Boolean(useContext(AccountsContext)?.configured)).current;
  // Fetched here, not in CashAccountsContent, so the request starts on route entry instead of
  // after the core data has loaded. The net-worth snapshot still waits for it (snapshotInputs).
  const {
    bundle: cardStatementsBundle,
    loading: cardStatementsLoading,
    loadError: cardStatementsError,
    reload: reloadCardStatements,
  } = useCardStatements(Boolean(user?.id));
  return (
    <DomainPage>
      {({ state, setState, loading }) =>
        loading ? (
          <p className="loading">Loading your financial data…</p>
        ) : (
          <>
            {cardStatementsError ? (
              <LoadErrorCallout
                title="Couldn’t load your card statements."
                onRetry={() => void reloadCardStatements()}
              >
                Card balances may be missing, so net worth shown here may be too high.
              </LoadErrorCallout>
            ) : null}
            <CashAccountsContent
              state={state}
              setState={setState}
              cardStatementsBundle={cardStatementsBundle}
              cardStatementsLoading={cardStatementsLoading}
              accountsCachedOnEnter={accountsCachedOnEnter}
            />
          </>
        )
      }
    </DomainPage>
  );
}
