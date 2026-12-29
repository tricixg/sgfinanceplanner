import { ALL_NAV_TABS, NAV_GROUPS, type AppRouteId, type NavTab } from "@/lib/nav-config";

/**
 * Pages the user can take out of the menu (Me → Customise your app). Hiding is tidying only: the
 * page still opens by link or search, and its data is untouched and keeps counting elsewhere.
 * Everything not listed here always shows. Saved in `dashboard_state.data.prefs.hiddenPages`.
 */
export const OPTIONAL_PAGES = {
  fire: {
    about: "When you could retire early",
    whenHidden: "Hidden, along with its Dashboard card",
  },
  bto: {
    about: "Flat price, grants, loan and cash needed",
    whenHidden: "Hidden. Payments still count in CPF Outlook",
  },
  miles: {
    about: "KrisFlyer miles and card points by expiry",
    whenHidden: "Hidden. Your data is kept",
  },
  poker: {
    about: "Buy-ins, cash-outs and session results",
    whenHidden: "Hidden. Your sessions are kept",
  },
  benefits: {
    about: "Dental, medical and allowance limits",
    whenHidden: "Hidden. Your claims are kept",
  },
  oncall: {
    about: "On-call days and extra pay",
    whenHidden: "Hidden. Pay already recorded still counts as income",
  },
  content: {
    about: "Brand jobs and Shopee commission",
    whenHidden: "Hidden. Your jobs and payouts are kept",
  },
} satisfies Partial<Record<AppRouteId, { about: string; whenHidden: string }>>;

export type OptionalPageId = keyof typeof OPTIONAL_PAGES;

export function isOptionalPage(id: unknown): id is OptionalPageId {
  return typeof id === "string" && Object.hasOwn(OPTIONAL_PAGES, id);
}

export const OPTIONAL_PAGE_COUNT = Object.keys(OPTIONAL_PAGES).length;

/** Optional pages in menu order, under their menu group. */
export const OPTIONAL_PAGE_GROUPS: { category: string; tabs: (NavTab & { id: OptionalPageId })[] }[] =
  NAV_GROUPS.map((g) => ({
    category: g.category,
    tabs: g.tabs.filter((t): t is NavTab & { id: OptionalPageId } => isOptionalPage(t.id)),
  })).filter((g) => g.tabs.length > 0);

/** The stored list with anything unknown (or no longer optional) dropped, so nothing gets stuck hidden. */
export function normalizeHiddenPages(raw: unknown): OptionalPageId[] {
  return Array.isArray(raw) ? [...new Set(raw.filter(isOptionalPage))] : [];
}

export function pageLabel(id: AppRouteId): string {
  return ALL_NAV_TABS.find((t) => t.id === id)?.label ?? id;
}

/** Split menu groups into what shows and the hidden pages among them. */
export function splitHiddenPages(
  groups: typeof NAV_GROUPS,
  hidden: readonly AppRouteId[]
): { shown: typeof NAV_GROUPS; hiddenTabs: NavTab[] } {
  if (hidden.length === 0) return { shown: groups, hiddenTabs: [] };
  return {
    shown: groups
      .map((g) => ({ ...g, tabs: g.tabs.filter((t) => !hidden.includes(t.id)) }))
      .filter((g) => g.tabs.length > 0),
    hiddenTabs: groups.flatMap((g) => g.tabs.filter((t) => hidden.includes(t.id))),
  };
}
