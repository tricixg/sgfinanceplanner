"use client";

import { useHiddenPages } from "@/contexts/HiddenPagesContext";
import { isOptionalPage, pageLabel } from "@/lib/app/hidden-pages";
import type { AppRouteId } from "@/lib/nav-config";

/** On a page the user hid but opened anyway (search, link, bookmark): say so, with a way back. */
export function HiddenPageNotice({ id }: { id: AppRouteId | undefined }) {
  const { isHidden, setShown, status } = useHiddenPages();
  if (!id || !isOptionalPage(id) || !isHidden(id)) return null;
  return (
    <div className="callout hidden-page-notice">
      <p>
        <b>{pageLabel(id)} is hidden from your menu.</b> You can still use it from here.
      </p>
      <button
        type="button"
        className="btn sm"
        disabled={status !== "ready"}
        onClick={() => setShown(id, true)}
      >
        Show in menu
      </button>
    </div>
  );
}
