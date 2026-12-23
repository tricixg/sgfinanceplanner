"use client";

import { useEffect } from "react";
import { startEarlyFetch } from "@/lib/early-fetch";

/**
 * While `when` is true (the app's core data is still loading), start the page's own GET
 * requests so they run alongside it; the page takes them with `fetchJsonEarly` when it mounts.
 * See lib/early-fetch.ts for why this never shows stale figures.
 */
export function useEarlyFetches(urls: readonly string[], when: boolean): void {
  const key = urls.join("\n");
  useEffect(() => {
    if (!when || !key) return;
    for (const url of key.split("\n")) startEarlyFetch(url);
  }, [key, when]);
}
