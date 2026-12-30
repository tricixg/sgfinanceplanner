"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { fetchJson } from "@/lib/fetch-json";
import type { ReimbursementHistoryItem, TransactionRecordType } from "@/lib/transactions/types";
import { errorMessage } from "@/lib/ui/notify";

/**
 * Reimbursements recorded against one transaction. `total` starts from the
 * figure the list page already has, then follows the loaded history.
 */
export function useReimbursements(
  recordType: TransactionRecordType,
  id: string,
  initialTotal: number
) {
  const [items, setItems] = useState<ReimbursementHistoryItem[] | null>(null);
  const [total, setTotal] = useState(initialTotal);
  const [loadError, setLoadError] = useState("");
  const latest = useRef(0);

  const reload = useCallback(async () => {
    const request = ++latest.current;
    try {
      const { res, data } = await fetchJson<{ items?: ReimbursementHistoryItem[]; error?: string }>(
        `/api/transactions/${recordType}/${id}/reimbursements`,
        { credentials: "include" }
      );
      if (request !== latest.current) return;
      if (!res.ok) throw new Error(data.error ?? "Failed to load reimbursements");
      const next = data.items ?? [];
      setItems(next);
      setTotal(next.reduce((sum, r) => sum + r.amount, 0));
      setLoadError("");
    } catch (e) {
      if (request !== latest.current) return;
      console.error("[useReimbursements] load failed", e);
      setLoadError(errorMessage(e, "Failed to load reimbursements"));
    }
  }, [recordType, id]);

  useEffect(() => {
    void reload();
  }, [reload]);

  /** Count a reimbursement just saved straight away, then load it into the history. */
  const recorded = useCallback(
    (amount: number) => {
      setTotal((t) => t + amount);
      void reload();
    },
    [reload]
  );

  return { items, total, loadError, reload, recorded };
}
