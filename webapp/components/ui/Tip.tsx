import type { ReactNode } from "react";
import { Icon } from "@/components/ui/Icon";

/** Page help, folded to one line so the figures come first. */
export function Tip({
  title = "How this works",
  children,
}: {
  title?: string;
  children: ReactNode;
}) {
  return (
    <details className="tip">
      <summary>
        <span aria-hidden="true">💡</span>
        {title}
        <Icon name="chevron-down" size={14} />
      </summary>
      <div className="tip-body">{children}</div>
    </details>
  );
}
