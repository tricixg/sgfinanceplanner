"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useAppData } from "@/hooks/useAppData";
import { normalizeFirePlan, type FirePlan } from "@/lib/fire/plan";
import { notifySaveFailed } from "@/lib/ui/notify";

const SAVE_DEBOUNCE_MS = 900;
const LOCAL_KEY = "sgfinance_fire_plan";

export type FirePlanSaveStatus = "idle" | "saving" | "saved" | "error";

function readLocal(userId: string | undefined): unknown {
  try {
    const raw = localStorage.getItem(userId ? `${LOCAL_KEY}:${userId}` : LOCAL_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeLocal(userId: string | undefined, plan: FirePlan) {
  try {
    localStorage.setItem(userId ? `${LOCAL_KEY}:${userId}` : LOCAL_KEY, JSON.stringify(plan));
  } catch (e) {
    console.warn("[useFirePlan] local save failed", e);
  }
}

/**
 * The FIRE planner's inputs. Edits apply instantly (so charts respond while a slider moves) and
 * are saved to `prefs.firePlanner` after a short pause. Without cloud sync the plan is kept in
 * this browser only. Other prefs keys are preserved on save.
 */
export function useFirePlan(userId: string | undefined) {
  const { state, savePrefs, configured } = useAppData();
  const cloud = Boolean(userId) && configured;
  const [plan, setPlan] = useState<FirePlan>(() =>
    normalizeFirePlan(state.prefs?.firePlanner ?? (typeof window === "undefined" ? null : readLocal(userId)))
  );
  const [status, setStatus] = useState<FirePlanSaveStatus>("idle");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prefsRef = useRef(state.prefs);
  const editedRef = useRef(false);
  useEffect(() => {
    prefsRef.current = state.prefs;
  }, [state.prefs]);

  // If prefs arrive after mount (e.g. a reload), adopt them unless the user has already edited.
  const storedKey = JSON.stringify(state.prefs?.firePlanner ?? null);
  useEffect(() => {
    if (editedRef.current || storedKey === "null") return;
    setPlan(normalizeFirePlan(JSON.parse(storedKey)));
  }, [storedKey]);

  const pendingRef = useRef<FirePlan | null>(null);

  const persist = useCallback(
    async (next: FirePlan) => {
      pendingRef.current = null;
      if (!cloud) {
        setStatus("saved");
        return;
      }
      setStatus("saving");
      try {
        await savePrefs({ ...(prefsRef.current ?? {}), firePlanner: next as unknown as Record<string, unknown> });
        setStatus("saved");
        console.info("[useFirePlan] saved");
      } catch (e) {
        console.error("[useFirePlan] save failed", e);
        setStatus("error");
        notifySaveFailed("your FIRE plan", e);
      }
    },
    [cloud, savePrefs]
  );

  const update = useCallback(
    (patch: Partial<FirePlan> | ((prev: FirePlan) => FirePlan)) => {
      editedRef.current = true;
      setPlan((prev) => {
        const raw = typeof patch === "function" ? patch(prev) : { ...prev, ...patch };
        const next = normalizeFirePlan(raw);
        // The browser copy is written at once, so nothing is lost if the page is left mid-pause.
        writeLocal(userId, next);
        pendingRef.current = next;
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => void persist(next), SAVE_DEBOUNCE_MS);
        return next;
      });
    },
    [persist, userId]
  );

  // Leaving the page during the pause still saves the last edit.
  const persistRef = useRef(persist);
  useEffect(() => {
    persistRef.current = persist;
  }, [persist]);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
      if (pendingRef.current) void persistRef.current(pendingRef.current);
    },
    []
  );

  return { plan, update, status, cloud };
}
