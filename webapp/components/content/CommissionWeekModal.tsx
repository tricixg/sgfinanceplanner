"use client";

import { useEffect, useState } from "react";
import { DecimalTextInput } from "@/components/DecimalInput";
import { addDays, weekStartOf } from "@/lib/content/commission";
import type { CommissionWeek, CommissionWeekInput } from "@/lib/content/types";
import { fmtOncallRange } from "@/lib/oncall/format";

type Props = {
  /** Null logs a new week. */
  week: CommissionWeek | null;
  /** Any day in the week offered for a new entry. */
  defaultDay: string;
  onSave: (input: CommissionWeekInput) => Promise<void>;
  onDelete: () => void;
  onClose: () => void;
};

export function CommissionWeekModal({ week, defaultDay, onSave, onDelete, onClose }: Props) {
  const [day, setDay] = useState(week?.weekStart ?? defaultDay);
  const [amount, setAmount] = useState(week ? String(week.amount) : "");
  const [note, setNote] = useState(week?.note ?? "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const locked = Boolean(week?.savingsTransactionId);
  const start = day ? weekStartOf(day) : "";

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);

  const save = async () => {
    setErr("");
    if (!start) return setErr("Pick a day in the week.");
    if (!(Number(amount) > 0)) return setErr("Enter an amount above 0.");
    setBusy(true);
    try {
      await onSave({ weekStart: start, amount: Number(amount), note });
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to save the week");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="commission-week-title">
      <div className="card modal-panel content-modal">
        <div className="modal-header">
          <h3 id="commission-week-title">{week ? "Edit week" : "Log a week"}</h3>
        </div>
        <div className="content-form">
          <label className="oncall-field">
            <span className="oncall-lbl">Any day in the week</span>
            <input type="date" value={day} onChange={(e) => setDay(e.target.value)} />
            {start ? <span className="oncall-hint">Week of {fmtOncallRange(start, addDays(start, 6))}</span> : null}
          </label>
          <label className="oncall-field">
            <span className="oncall-lbl">Commission (S$)</span>
            <DecimalTextInput value={amount} onChange={setAmount} disabled={locked} />
            <span className="oncall-hint">Commission only. Record job pay under Brand jobs.</span>
          </label>
          {locked ? <p className="oncall-hint">Undo the payment to change the amount.</p> : null}
          <label className="oncall-field">
            <span className="oncall-lbl">Note</span>
            <input type="text" value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
        </div>
        {err ? (
          <p className="pin-error" role="alert">
            {err}
          </p>
        ) : null}
        <div className="toolbar content-modal-actions">
          {week && !locked ? (
            <button type="button" className="btn del" disabled={busy} onClick={onDelete}>
              Delete
            </button>
          ) : null}
          <button type="button" className="btn ghost" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn" disabled={busy} onClick={() => void save()}>
            {busy ? "Saving…" : "Save"}
          </button>
        </div>
      </div>
    </div>
  );
}
