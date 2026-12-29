"use client";

import { useCallback, useContext, useEffect, useState } from "react";
import { AppDataContext } from "@/contexts/app-data-contexts";
import { useDomainEvent } from "@/hooks/useDomainEvent";
import { fetchJson } from "@/lib/fetch-json";
import type { PremiumsPaid } from "@/lib/insurance/premiums-paid";

/** Premiums paid so far by policy id (insurance and ILP). */
export function usePremiumsPaid(): { paid: Record<string, PremiumsPaid> | null; error: boolean } {
  const enabled = Boolean(useContext(AppDataContext)?.configured);
  const [paid, setPaid] = useState<Record<string, PremiumsPaid> | null>(null);
  const [error, setError] = useState(false);

  const load = useCallback(async () => {
    if (!enabled) return;
    try {
      const { res, data } = await fetchJson<{ error?: string; paid?: Record<string, PremiumsPaid> }>(
        "/api/insurance/payments",
        { credentials: "include" }
      );
      if (!res.ok || !data.paid) throw new Error(data.error ?? "Failed to load premiums paid");
      setPaid(data.paid);
      setError(false);
    } catch (e) {
      console.error("[usePremiumsPaid] load failed", e);
      setPaid(null);
      setError(true);
    }
  }, [enabled]);

  useEffect(() => {
    void load();
  }, [load]);
  useDomainEvent(["expense:changed", "recurring:changed", "loans:changed", "profile:changed"], () => {
    void load();
  });

  return { paid, error };
}
