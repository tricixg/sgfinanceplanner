import { isSupabaseAuthConfigured } from "@/lib/supabase/env";

/**
 * Local-only mode (README: "Without Supabase configured, the app still runs using browser
 * `localStorage` only (no sign-in)"; footer: "otherwise saves to your browser").
 *
 * With no Supabase there is no user and no API to save to, so the profile fields edited
 * through `setState` (CPF balances, salary, cash, ...) are kept here instead.
 */
export const LOCAL_PROFILE_KEY = "sgfinance_local_profile";

/** True when there is nobody signed in because Supabase isn't configured at all. */
export function isLocalOnlyMode(signedIn: boolean): boolean {
  return !signedIn && !isSupabaseAuthConfigured();
}

/** The saved fields, limited to `keys`; null when nothing (valid) is stored. */
export function readLocalProfile<K extends string>(
  keys: readonly K[]
): Partial<Record<K, unknown>> | null {
  try {
    const raw = localStorage.getItem(LOCAL_PROFILE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const out: Partial<Record<K, unknown>> = {};
    for (const k of keys) {
      if (k in parsed) out[k] = (parsed as Record<string, unknown>)[k];
    }
    return Object.keys(out).length ? out : null;
  } catch (e) {
    console.warn("[local-profile] read failed", e);
    return null;
  }
}

export function writeLocalProfile(profile: Record<string, unknown>): void {
  try {
    localStorage.setItem(LOCAL_PROFILE_KEY, JSON.stringify(profile));
  } catch (e) {
    console.warn("[local-profile] save failed", e);
  }
}
