"use client";

import { useCallback, useEffect, useState } from "react";
import { fetchJson } from "@/lib/fetch-json";
import type { IncomeCategory, IncomeCategoryInput } from "@/lib/income/types";
import { errorMessage } from "@/lib/ui/notify";

export function useIncomeCategories(enabled: boolean) {
  const [categories, setCategories] = useState<IncomeCategory[]>([]);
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
        categories?: IncomeCategory[];
        error?: string;
      }>("/api/income-categories", { credentials: "include" });
      if (!res.ok) {
        setConfigured(false);
        setLoadError(data.error ?? "Couldn't load your income categories.");
        return;
      }
      if (!data.configured) {
        setConfigured(false);
        setCategories([]);
        return;
      }
      setConfigured(true);
      setCategories(data.categories ?? []);
      console.info("[useIncomeCategories] loaded", data.categories?.length);
    } catch (e) {
      console.error("[useIncomeCategories] load failed", e);
      setConfigured(false);
      setLoadError(errorMessage(e, "Couldn't load your income categories."));
    } finally {
      setLoading(false);
    }
  }, [enabled]);

  useEffect(() => {
    void load();
  }, [load]);

  const save = useCallback(
    async (incoming: IncomeCategoryInput[], deletedIds: string[] = []) => {
      const { res, data } = await fetchJson<{
        categories?: IncomeCategory[];
        error?: string;
      }>("/api/income-categories", {
        method: "PUT",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ categories: incoming, deletedIds }),
      });
      if (!res.ok) {
        throw new Error(data.error ?? "Failed to save income categories");
      }
      setCategories(data.categories ?? []);
      console.info("[useIncomeCategories] saved", { count: data.categories?.length });
    },
    []
  );

  return { categories, loading, configured, loadError, reload: load, save };
}
