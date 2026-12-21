"use client";

import { useCallback, useEffect, useState } from "react";
import { fetchJson } from "@/lib/fetch-json";
import { errorMessage } from "@/lib/ui/notify";
import { dispatchDomainEvent } from "@/lib/events/domain-events";
import { useDomainEvent } from "@/hooks/useDomainEvent";
import type { TaxAssessment } from "@/lib/tax/types";

/** Years of assessment with their payment plans; reloads when payments change. */
export function useTax(enabled: boolean) {
  const [assessments, setAssessments] = useState<TaxAssessment[]>([]);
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
      const { res, data } = await fetchJson<{
        configured?: boolean;
        assessments?: TaxAssessment[];
        error?: string;
      }>("/api/tax", { credentials: "include" });
      if (!res.ok) {
        setLoadError(data.error ?? "Couldn't load your tax records.");
        console.error("[useTax] load failed", data.error);
        return;
      }
      setConfigured(Boolean(data.configured));
      setAssessments(data.assessments ?? []);
      console.info("[useTax] loaded", { assessments: data.assessments?.length ?? 0 });
    } catch (e) {
      console.error("[useTax] load failed", e);
      setLoadError(errorMessage(e, "Couldn't load your tax records."));
    } finally {
      setLoading(false);
    }
  }, [enabled]);

  useEffect(() => {
    void load();
  }, [load]);

  useDomainEvent(["tax:changed", "expense:changed"], () => {
    void load();
  });

  /** Saves one YA; returns its id. Throws with the server's message on failure. */
  const save = useCallback(async (a: TaxAssessment): Promise<string> => {
    const { res, data } = await fetchJson<{
      id?: string;
      assessments?: TaxAssessment[];
      error?: string;
    }>("/api/tax", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(a),
    });
    if (!res.ok || !data.id) throw new Error(data.error ?? "Failed to save");
    setAssessments(data.assessments ?? []);
    dispatchDomainEvent(["tax:changed", "recurring:changed"]);
    return data.id;
  }, []);

  const remove = useCallback(async (id: string): Promise<void> => {
    const { res, data } = await fetchJson<{ assessments?: TaxAssessment[]; error?: string }>(
      `/api/tax/${id}`,
      { method: "DELETE", credentials: "include" }
    );
    if (!res.ok) throw new Error(data.error ?? "Failed to delete");
    setAssessments(data.assessments ?? []);
    dispatchDomainEvent(["tax:changed", "recurring:changed"]);
  }, []);

  return { assessments, loading, configured, loadError, reload: load, save, remove };
}
