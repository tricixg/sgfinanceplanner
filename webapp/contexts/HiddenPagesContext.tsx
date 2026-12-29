"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { AppDataContext } from "@/contexts/app-data-contexts";
import {
  isOptionalPage,
  normalizeHiddenPages,
  pageLabel,
  type OptionalPageId,
} from "@/lib/app/hidden-pages";
import type { AppRouteId } from "@/lib/nav-config";
import { notifySaveFailed, notifySuccess } from "@/lib/ui/notify";

type HiddenPagesValue = {
  hidden: readonly OptionalPageId[];
  /** `loading` / `error`: the saved choices aren't known, so they can't be changed yet. */
  status: "loading" | "ready" | "error";
  isHidden: (id: AppRouteId) => boolean;
  setShown: (id: OptionalPageId, shown: boolean) => void;
  showAll: () => void;
};

const NOTHING_HIDDEN: HiddenPagesValue = {
  hidden: [],
  status: "loading",
  isHidden: () => false,
  setShown: () => {},
  showAll: () => {},
};

const HiddenPagesContext = createContext<HiddenPagesValue>(NOTHING_HIDDEN);

export function useHiddenPages(): HiddenPagesValue {
  return useContext(HiddenPagesContext);
}

const storageKey = (userId: string | undefined) => `nav:hidden-pages:${userId ?? "local"}`;

function readStored(userId: string | undefined): OptionalPageId[] {
  try {
    return normalizeHiddenPages(JSON.parse(window.localStorage.getItem(storageKey(userId)) ?? "[]"));
  } catch {
    // Storage can be unavailable (private mode) or hold junk; the account copy still arrives.
    return [];
  }
}

function writeStored(userId: string | undefined, hidden: readonly OptionalPageId[]) {
  try {
    window.localStorage.setItem(storageKey(userId), JSON.stringify(hidden));
  } catch {
    // Only a copy: signed in, the account holds the real one.
  }
}

/**
 * Which optional pages the user hid. Signed in, the account's prefs are the source of truth and
 * this browser keeps a copy, so the menu is right from the first paint instead of dropping pages
 * once prefs arrive. Without Supabase the browser copy is all there is.
 */
export function HiddenPagesProvider({
  userId,
  children,
}: {
  userId: string | undefined;
  children: ReactNode;
}) {
  const appData = useContext(AppDataContext);
  const cloud = Boolean(userId);
  const ensureDomains = appData?.ensureDomains;
  const savePrefs = appData?.savePrefs;
  const prefsStatus = appData?.domainStatus.prefs;

  // The menu is on every page, so every page needs prefs (one small request per sign-in).
  useEffect(() => {
    if (cloud) ensureDomains?.(["prefs"]);
  }, [cloud, ensureDomains]);

  const [stored, setStored] = useState(() => ({ userId, hidden: readStored(userId) }));
  if (stored.userId !== userId) setStored({ userId, hidden: readStored(userId) });

  // Read prefs only once loaded: before that the field is a placeholder, not the user's choice.
  const savedKey =
    cloud && prefsStatus === "ready"
      ? JSON.stringify(normalizeHiddenPages(appData?.state.prefs?.hiddenPages))
      : null;
  // A change on its way to the account; shown at once, dropped if the save fails.
  const [pending, setPending] = useState<OptionalPageId[] | null>(null);

  const hidden = useMemo<OptionalPageId[]>(
    () => pending ?? (savedKey ? JSON.parse(savedKey) : stored.hidden),
    [pending, savedKey, stored.hidden]
  );

  useEffect(() => {
    if (savedKey) writeStored(userId, JSON.parse(savedKey));
  }, [savedKey, userId]);

  // Saves run one at a time and only the newest matters, so quick taps can't land out of order.
  const seqRef = useRef(0);
  const queueRef = useRef<Promise<void>>(Promise.resolve());
  const save = useCallback(
    (next: OptionalPageId[]) => {
      if (!cloud) {
        writeStored(userId, next);
        setStored({ userId, hidden: next });
        return;
      }
      if (!savePrefs) return;
      const seq = ++seqRef.current;
      setPending(next);
      queueRef.current = queueRef.current.then(async () => {
        if (seq !== seqRef.current) return;
        try {
          await savePrefs({ hiddenPages: next });
          console.info("[HiddenPages] saved", { hidden: next });
        } catch (e) {
          console.error("[HiddenPages] save failed", e);
          if (seq === seqRef.current) notifySaveFailed("your menu", e);
        }
        if (seq === seqRef.current) setPending(null);
      });
    },
    [cloud, savePrefs, userId]
  );

  const status = !cloud || prefsStatus === "ready" ? "ready" : prefsStatus === "error" ? "error" : "loading";

  const value = useMemo<HiddenPagesValue>(() => {
    const change = (next: OptionalPageId[], message: string) => {
      save(next);
      notifySuccess(message, { label: "Undo", onClick: () => save([...hidden]) });
    };
    return {
      hidden,
      status,
      isHidden: (id) => isOptionalPage(id) && hidden.includes(id),
      setShown: (id, shown) => {
        const others = hidden.filter((h) => h !== id);
        if (shown) change(others, `${pageLabel(id)} is back in your menu`);
        else change([...others, id], `${pageLabel(id)} hidden from your menu`);
      },
      showAll: () => change([], "All pages are back in your menu"),
    };
  }, [hidden, status, save]);

  return <HiddenPagesContext.Provider value={value}>{children}</HiddenPagesContext.Provider>;
}
