"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Icon } from "@/components/ui/Icon";
import { useHiddenPages } from "@/contexts/HiddenPagesContext";
import { splitHiddenPages } from "@/lib/app/hidden-pages";
import { appConfig } from "@/lib/config";
import { HOME_HREF, NAV_GROUPS, searchNav } from "@/lib/nav-config";

type Props = {
  open: boolean;
  onClose: () => void;
};

const HIDDEN_CATEGORY = "Hidden pages";
const COLLAPSED_STORAGE_KEY = "nav:collapsed";

function readCollapsed(): Record<string, boolean> {
  try {
    const saved: unknown = JSON.parse(window.localStorage.getItem(COLLAPSED_STORAGE_KEY) ?? "{}");
    return saved && typeof saved === "object" ? (saved as Record<string, boolean>) : {};
  } catch {
    // Storage can be unavailable (private mode) or hold junk; start with every group open.
    return {};
  }
}

function saveCollapsed(category: string, collapsed: boolean) {
  try {
    window.localStorage.setItem(
      COLLAPSED_STORAGE_KEY,
      JSON.stringify({ ...readCollapsed(), [category]: collapsed })
    );
  } catch {
    // Non-critical preference.
  }
}

export function AppSidebar({ open, onClose }: Props) {
  const pathname = usePathname();
  const router = useRouter();
  const [query, setQuery] = useState("");
  const searching = query.trim() !== "";
  const { hidden } = useHiddenPages();
  // Hidden pages leave the menu but stay findable: a search lists them last, marked Hidden.
  const { shown, hiddenTabs } = splitHiddenPages(searching ? searchNav(query) : NAV_GROUPS, hidden);
  const groups =
    searching && hiddenTabs.length > 0
      ? [...shown, { category: HIDDEN_CATEGORY, tabs: hiddenTabs }]
      : shown;
  const [collapsedByCategory, setCollapsedByCategory] = useState<Record<string, boolean>>({});

  const isActive = (href: string) =>
    pathname === href || pathname.startsWith(`${href}/`) || pathname.startsWith(`${href}?`);

  useEffect(() => {
    setCollapsedByCategory((prev) => {
      const next = { ...readCollapsed(), ...prev };
      for (const group of NAV_GROUPS) {
        const hasActive = group.tabs.some((t) => isActive(t.href));
        if (hasActive) next[group.category] = false;
        else if (!(group.category in next)) next[group.category] = false;
      }
      return next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);

  // Drawer behaviour (tablet / mobile): Escape closes, page behind does not scroll.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKey);
    };
  }, [open, onClose]);

  return (
    <>
      {open ? (
        <button
          type="button"
          className="sidebar-backdrop"
          aria-label="Close menu"
          onClick={() => {
            onClose();
            console.info("[AppSidebar] closed via backdrop");
          }}
        />
      ) : null}

      <aside
        className={`sidebar ${open ? "sidebar--open" : ""}`}
        aria-label="Main navigation"
      >
        <Link href={HOME_HREF} prefetch={false} className="sidebar-brand" onClick={onClose}>
          <div className="kicker">{appConfig.kicker}</div>
          <div className="sidebar-title">{appConfig.title}</div>
          <div className="asof">{appConfig.asOf}</div>
        </Link>
        <form
          className="sidebar-search"
          role="search"
          onSubmit={(e) => {
            e.preventDefault();
            const first = searching ? groups[0]?.tabs[0] : undefined;
            if (!first) return;
            setQuery("");
            onClose();
            router.push(first.href);
          }}
        >
          <input
            type="search"
            value={query}
            placeholder="Find a page"
            aria-label="Find a page"
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              // First Escape clears the search; the next one closes the drawer.
              if (e.key === "Escape" && query) {
                e.nativeEvent.stopPropagation();
                setQuery("");
              }
            }}
          />
        </form>
        <nav className="sidebar-nav" id="sidebar-nav">
          {groups.length === 0 ? (
            <p className="sidebar-search-empty" role="status">
              No pages match “{query.trim()}”.
            </p>
          ) : null}
          {groups.map((group) => {
            const collapsed = !searching && (collapsedByCategory[group.category] ?? false);
            return (
              <div key={group.category} className="sidebar-group">
                <button
                  type="button"
                  className="sidebar-category sidebar-category-toggle"
                  aria-expanded={!collapsed}
                  disabled={searching}
                  onClick={() => {
                    setCollapsedByCategory((prev) => ({
                      ...prev,
                      [group.category]: !collapsed,
                    }));
                    saveCollapsed(group.category, !collapsed);
                  }}
                >
                  <span>{group.category}</span>
                  <span className="sidebar-category-caret">
                    <Icon name="chevron-down" size={14} />
                  </span>
                </button>
                <div
                  className={`sidebar-group-tabs ${collapsed ? "sidebar-group-tabs--collapsed" : ""}`}
                >
                  {group.tabs.map((t) => {
                    const active = isActive(t.href);
                    return (
                      <Link
                        key={t.id}
                        href={t.href}
                        // Every page is a static client shell, so prefetching all ~26 of them
                        // on each page load buys almost nothing and costs a request each.
                        prefetch={false}
                        className={`sidebar-tab ${active ? "on" : ""}`}
                        aria-current={active ? "page" : undefined}
                        onClick={() => {
                          setQuery("");
                          onClose();
                          console.info("[AppSidebar] nav", t.href);
                        }}
                      >
                        <Icon name={t.icon} />
                        <span>{t.label}</span>
                        {group.category === HIDDEN_CATEGORY ? (
                          <span className="sidebar-tab-hidden">Hidden</span>
                        ) : null}
                      </Link>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </nav>
      </aside>
    </>
  );
}
