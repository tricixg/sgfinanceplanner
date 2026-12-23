"use client";

import { useCallback, useEffect, useState } from "react";
import { useDomainEvent } from "@/hooks/useDomainEvent";
import type {
  CommissionLogInput,
  CommissionPaymentInput,
  CommissionWeekInput,
  ContentBundle,
  ContentJobInput,
  ContentPayoutInput,
} from "@/lib/content/types";
import { dispatchDomainEvent, type DomainEventName } from "@/lib/events/domain-events";
import { fetchJson } from "@/lib/fetch-json";
import { errorMessage } from "@/lib/ui/notify";

const EMPTY: ContentBundle = { jobs: [], payouts: [], commissions: [] };

/** Payouts can add or remove a deposit, so account and income pages refresh too. */
const PAYOUT_EVENTS: DomainEventName[] = ["content:changed", "accounts:changed", "savings:changed"];

type BundleResponse = Partial<ContentBundle> & { configured?: boolean; error?: string };

const toBundle = (d: BundleResponse): ContentBundle => ({
  jobs: d.jobs ?? [],
  payouts: d.payouts ?? [],
  commissions: d.commissions ?? [],
});

export function useContent(enabled: boolean) {
  const [bundle, setBundle] = useState<ContentBundle>(EMPTY);
  const [loading, setLoading] = useState(enabled);
  const [configured, setConfigured] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!enabled) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setLoadError(null);
    try {
      const { res, data } = await fetchJson<BundleResponse>("/api/content", { credentials: "include" });
      if (!res.ok) throw new Error(data.error ?? "Couldn't load your content jobs.");
      setConfigured(Boolean(data.configured));
      setBundle(toBundle(data));
      console.info("[useContent] loaded", { jobs: data.jobs?.length ?? 0 });
    } catch (e) {
      console.error("[useContent] load failed", e);
      setLoadError(errorMessage(e, "Couldn't load your content jobs."));
    } finally {
      setLoading(false);
    }
  }, [enabled]);

  useEffect(() => {
    void load();
  }, [load]);

  // A deposit added or deleted elsewhere changes what a payout can link to.
  useDomainEvent(["content:changed", "savings:changed"], () => void load());

  const mutate = useCallback(
    async (
      url: string,
      method: "POST" | "PATCH" | "DELETE",
      body: unknown,
      events: DomainEventName[],
      fallback: string
    ) => {
      const { res, data } = await fetchJson<BundleResponse>(url, {
        method,
        credentials: "include",
        headers: body === undefined ? undefined : { "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      if (!res.ok) throw new Error(data.error ?? fallback);
      setBundle(toBundle(data));
      dispatchDomainEvent(events);
    },
    []
  );

  const addJob = useCallback(
    (input: ContentJobInput) =>
      mutate("/api/content/jobs", "POST", input, ["content:changed"], "Failed to add the job"),
    [mutate]
  );
  const updateJob = useCallback(
    (id: string, input: ContentJobInput) =>
      mutate(`/api/content/jobs/${id}`, "PATCH", input, ["content:changed"], "Failed to save the job"),
    [mutate]
  );
  const deleteJob = useCallback(
    (id: string) =>
      mutate(`/api/content/jobs/${id}`, "DELETE", undefined, ["content:changed"], "Failed to delete the job"),
    [mutate]
  );
  const recordPayout = useCallback(
    (input: ContentPayoutInput) =>
      mutate("/api/content/payouts", "POST", input, PAYOUT_EVENTS, "Failed to record the payout"),
    [mutate]
  );
  const deletePayout = useCallback(
    (id: string) =>
      mutate(`/api/content/payouts/${id}`, "DELETE", undefined, PAYOUT_EVENTS, "Failed to delete the payout"),
    [mutate]
  );
  /** Log a new week, with its deposit when it is already paid. */
  const logWeek = useCallback(
    (input: CommissionLogInput) =>
      mutate(
        "/api/content/commissions",
        "POST",
        input,
        input.deposit ? PAYOUT_EVENTS : ["content:changed"],
        "Failed to save the week"
      ),
    [mutate]
  );
  const updateWeek = useCallback(
    (id: string, input: CommissionWeekInput) =>
      mutate(`/api/content/commissions/${id}`, "PATCH", input, ["content:changed"], "Failed to save the week"),
    [mutate]
  );
  const deleteWeek = useCallback(
    (id: string) =>
      mutate(`/api/content/commissions/${id}`, "DELETE", undefined, ["content:changed"], "Failed to delete the week"),
    [mutate]
  );
  const payWeeks = useCallback(
    (input: CommissionPaymentInput) =>
      mutate("/api/content/commissions/payment", "POST", input, PAYOUT_EVENTS, "Failed to record the payment"),
    [mutate]
  );
  const undoWeekPayment = useCallback(
    (id: string) =>
      mutate(`/api/content/commissions/${id}/payment`, "DELETE", undefined, PAYOUT_EVENTS, "Failed to undo the payment"),
    [mutate]
  );

  return {
    ...bundle,
    loading,
    configured,
    loadError,
    reload: load,
    addJob,
    updateJob,
    deleteJob,
    recordPayout,
    deletePayout,
    logWeek,
    updateWeek,
    deleteWeek,
    payWeeks,
    undoWeekPayment,
  };
}
