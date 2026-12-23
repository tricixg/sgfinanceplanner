"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useAppData } from "@/hooks/useAppData";
import { defaultCashPlan, normalizeCashPlan, type CashPlan } from "@/lib/cash-plan/plan";
import { notifySaveFailed } from "@/lib/ui/notify";

const SAVE_DEBOUNCE_MS = 700;
const LOCAL_KEY = "sgfinance_cash_plan";

export type CashPlanSaveStatus = "idle" | "saving" | "saved" | "error";

function readLocal(): unknown {
  try {
    return JSON.parse(localStorage.getItem(LOCAL_KEY) ?? "null");
  } catch {
    return null;
  }
}

/**
 * The This Month Cashflow lists. Edits apply at once and are saved to `prefs.cashPlan` after a
 * short pause; without a signed-in user they are kept in this browser only.
 */
export function useCashPlan(signedIn: boolean, ym: string, takeHome: number) {
  const { state, savePrefs } = useAppData();
  const stored = state.prefs?.cashPlan;
  const [edited, setEdited] = useState<CashPlan | null>(() =>
    signedIn || typeof window === "undefined" ? null : normalizeCashPlan(readLocal())
  );
  const [status, setStatus] = useState<CashPlanSaveStatus>("idle");
  const plan = edited ?? normalizeCashPlan(stored) ?? defaultCashPlan(ym, takeHome);

  const planRef = useRef(plan);
  planRef.current = plan;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pending = useRef<CashPlan | null>(null);
  // Saves run one after another so an older one can never land last.
  const queue = useRef<Promise<void>>(Promise.resolve());

  const flush = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const next = pending.current;
    if (!next) return;
    pending.current = null;
    queue.current = queue.current.then(async () => {
      try {
        if (signedIn) await savePrefs({ cashPlan: next as unknown as Record<string, unknown> });
        else localStorage.setItem(LOCAL_KEY, JSON.stringify(next));
        if (!pending.current) setStatus("saved");
      } catch (e) {
        console.error("[useCashPlan] save failed", e);
        setStatus("error");
        notifySaveFailed("your cash list", e);
      }
    });
  }, [savePrefs, signedIn]);

  const update = useCallback(
    (fn: (prev: CashPlan) => CashPlan) => {
      const next = fn(planRef.current);
      planRef.current = next;
      pending.current = next;
      setEdited(next);
      setStatus("saving");
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(flush, SAVE_DEBOUNCE_MS);
    },
    [flush]
  );

  // Leaving the page (or switching app on a phone) during the pause still saves the last edit.
  const flushRef = useRef(flush);
  flushRef.current = flush;
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === "hidden") flushRef.current();
    };
    document.addEventListener("visibilitychange", onHide);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      flushRef.current();
    };
  }, []);

  return { plan, update, status };
}
