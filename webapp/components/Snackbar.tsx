"use client";

import { useEffect } from "react";
import type { NoticeAction } from "@/lib/ui/notify";
import { RequestIdTag } from "@/components/ui/RequestIdTag";

type Props = {
  message: string;
  variant?: "success" | "error";
  durationMs?: number;
  /** One button beside the message, e.g. Undo. Pressing it also dismisses the message. */
  action?: NoticeAction;
  onDismiss: () => void;
};

export function Snackbar({
  message,
  variant = "success",
  durationMs = 2500,
  action,
  onDismiss,
}: Props) {
  useEffect(() => {
    if (!message) return;
    const t = setTimeout(() => {
      onDismiss();
      console.info("[Snackbar] dismissed", { message });
    }, durationMs);
    return () => clearTimeout(t);
    // `action` changes with every notice, so a repeated message gets its full time again.
  }, [message, durationMs, action, onDismiss]);

  if (!message) return null;

  return (
    <div
      className={`snackbar snackbar--${variant} ${action ? "snackbar--action" : ""}`}
      role="status"
      aria-live="polite"
    >
      {message}
      {action ? (
        <button
          type="button"
          className="btn ghost sm"
          onClick={() => {
            onDismiss();
            action.onClick();
          }}
        >
          {action.label}
        </button>
      ) : null}
      {variant === "error" ? <RequestIdTag message={message} /> : null}
    </div>
  );
}
