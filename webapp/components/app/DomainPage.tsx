"use client";

import { createEmptyState } from "@/lib/finance/defaults";
import { useAppData } from "@/hooks/useAppData";
import { useAppSession } from "@/contexts/AppSessionContext";
import { DomainLoadErrorBanners } from "@/components/app/DomainLoadErrorBanners";

type Props = {
  children: (ctx: {
    state: ReturnType<typeof useAppData>["state"];
    setState: ReturnType<typeof useAppData>["setState"];
    cardsApi: ReturnType<typeof useAppData>["cardsApi"];
    loading: boolean;
    snapshotsLoading: boolean;
  }) => React.ReactNode;
};

/** Domain tab content — reads session-cached app data from AppDataProvider. */
export function DomainPage({ children }: Props) {
  const user = useAppSession();
  const { state, setState, loading, snapshotsLoading, cardsApi, localMode } = useAppData();

  return (
    <>
      <DomainLoadErrorBanners />
      {children({
        // Signed out (about to be redirected to sign in): never show the last user's data.
        // Local-only mode has no user at all; there `state` is this browser's own data.
        state: user?.id || localMode ? state : createEmptyState(),
        setState,
        cardsApi,
        loading,
        snapshotsLoading,
      })}
    </>
  );
}
