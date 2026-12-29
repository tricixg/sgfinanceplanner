"use client";

import { useContext } from "react";
import { LoadErrorCallout } from "@/components/app/LoadErrorCallout";
import { Icon } from "@/components/ui/Icon";
import { AppDataContext } from "@/contexts/app-data-contexts";
import { useHiddenPages } from "@/contexts/HiddenPagesContext";
import { OPTIONAL_PAGE_COUNT, OPTIONAL_PAGE_GROUPS, OPTIONAL_PAGES } from "@/lib/app/hidden-pages";

/** Me → Customise your app: a switch per optional page. Changes save as they are made. */
export function CustomiseAppCard() {
  const { hidden, status, isHidden, setShown, showAll } = useHiddenPages();
  const appData = useContext(AppDataContext);

  return (
    <>
      <div className="section-head">
        <h2>Customise your app</h2>
        <button
          type="button"
          className="btn ghost sm"
          disabled={status !== "ready" || hidden.length === 0}
          onClick={showAll}
        >
          Show all
        </button>
      </div>
      <p className="note page-switches-intro">
        Turn off pages you don’t use to take them out of the menu. Nothing is deleted, and you can
        turn them back on here any time.
      </p>
      {status === "error" ? (
        <LoadErrorCallout
          title="Couldn’t load your menu choices."
          channel="domain:prefs"
          onRetry={() => void appData?.reload()}
        >
          You can change them once they load.
        </LoadErrorCallout>
      ) : null}
      <div className="card page-switches">
        {OPTIONAL_PAGE_GROUPS.map((group) => (
          <div key={group.category} role="group" aria-label={group.category}>
            <h3>{group.category}</h3>
            {group.tabs.map((t) => {
              const shown = !isHidden(t.id);
              const { about, whenHidden } = OPTIONAL_PAGES[t.id];
              return (
                <label key={t.id} className={`page-switch ${shown ? "" : "page-switch--off"}`}>
                  <span className="page-switch-icon">
                    <Icon name={t.icon} />
                  </span>
                  <span className="page-switch-text">
                    <span className="page-switch-name" id={`page-switch-${t.id}`}>
                      {t.label}
                    </span>
                    <span className="page-switch-about" id={`page-switch-${t.id}-about`}>
                      {shown ? about : whenHidden}
                    </span>
                  </span>
                  <input
                    type="checkbox"
                    role="switch"
                    className="switch"
                    checked={shown}
                    disabled={status !== "ready"}
                    aria-labelledby={`page-switch-${t.id}`}
                    aria-describedby={`page-switch-${t.id}-about`}
                    onChange={(e) => setShown(t.id, e.target.checked)}
                  />
                </label>
              );
            })}
          </div>
        ))}
        <p className="note">
          {hidden.length === 0
            ? `All ${OPTIONAL_PAGE_COUNT} optional pages shown.`
            : `${OPTIONAL_PAGE_COUNT - hidden.length} of ${OPTIONAL_PAGE_COUNT} optional pages shown.`}{" "}
          Everyday pages such as Budget, Expenses and Credit Cards always stay in the menu.
        </p>
      </div>
    </>
  );
}
