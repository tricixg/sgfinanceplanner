"use client";

import { useCallback, useState } from "react";
import type { NoticeAction } from "@/lib/ui/notify";

export function useSnackbar(defaultDurationMs = 2500) {
  const [message, setMessage] = useState("");
  const [variant, setVariant] = useState<"success" | "error">("success");
  const [action, setAction] = useState<NoticeAction | undefined>();
  const [durationMs, setDurationMs] = useState(defaultDurationMs);

  const dismiss = useCallback(() => setMessage(""), []);

  const show = useCallback(
    (msg: string, opts?: { error?: boolean; durationMs?: number; action?: NoticeAction }) => {
      setMessage(msg);
      setVariant(opts?.error ? "error" : "success");
      setAction(opts?.action);
      setDurationMs(opts?.durationMs ?? defaultDurationMs);
      console.info("[useSnackbar] show", { msg, error: opts?.error });
    },
    [defaultDurationMs]
  );

  return { message, variant, durationMs, action, show, dismiss };
}
