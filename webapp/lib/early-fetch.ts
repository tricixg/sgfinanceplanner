import { fetchJson } from "@/lib/fetch-json";
import { onAnyDomainEvent } from "@/lib/events/domain-events";

/**
 * Start a page's own GET requests while the app's core data is still loading, instead of
 * waiting for the page to render first (PERF-03, PERF-05).
 *
 * This is NOT a cache. A response started here is handed out at most once, only if it was
 * started in the last EARLY_FETCH_MAX_AGE_MS, and every entry is dropped the moment any
 * domain event fires (any save in this tab). So the figures a page shows from it are never
 * older than the request the page would have made itself a moment later; a page that finds
 * nothing here makes its own request exactly as before.
 */

export const EARLY_FETCH_MAX_AGE_MS = 10_000;

type Entry<T> = { promise: Promise<{ res: Response; data: T }>; startedAt: number };

const entries = new Map<string, Entry<unknown>>();

let unsubscribe: (() => void) | null = null;
function watchForSaves() {
  if (unsubscribe) return;
  unsubscribe = onAnyDomainEvent(() => {
    if (entries.size) console.info("[early-fetch] dropped after a save", { count: entries.size });
    entries.clear();
  });
}

/** Start a GET now (once per URL) so the page that needs it can pick it up when it mounts. */
export function startEarlyFetch(url: string): void {
  if (typeof window === "undefined") return;
  watchForSaves();
  const existing = entries.get(url);
  if (existing && Date.now() - existing.startedAt <= EARLY_FETCH_MAX_AGE_MS) return;
  const promise = fetchJson<unknown>(url, { credentials: "include" });
  // Nobody may ever take this one (the user left the page); don't report it as unhandled.
  // Whoever takes it still sees the rejection.
  promise.catch(() => {});
  entries.set(url, { promise, startedAt: Date.now() });
  console.info("[early-fetch] started", { url });
}

/**
 * The request started early for `url`, if there is a fresh one; it is removed so it is used
 * once. Returns null when the caller should make its own request.
 */
export function takeEarlyFetch<T>(url: string): Promise<{ res: Response; data: T }> | null {
  const entry = entries.get(url);
  if (!entry) return null;
  entries.delete(url);
  if (Date.now() - entry.startedAt > EARLY_FETCH_MAX_AGE_MS) return null;
  return entry.promise as Promise<{ res: Response; data: T }>;
}

/** `fetchJson(url, { credentials: "include" })`, using the early request when there is one. */
export function fetchJsonEarly<T>(url: string): Promise<{ res: Response; data: T }> {
  return takeEarlyFetch<T>(url) ?? fetchJson<T>(url, { credentials: "include" });
}

/** Test helper. */
export function clearEarlyFetches(): void {
  entries.clear();
}
