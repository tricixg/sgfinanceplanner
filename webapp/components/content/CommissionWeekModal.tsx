"use client";

import { useEffect, useState } from "react";
import { DecimalTextInput } from "@/components/DecimalInput";
import { DepositFields } from "@/components/content/DepositFields";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { findContentIncomeCategory } from "@/lib/content/calc";
import { addDays, weekStartOf } from "@/lib/content/commission";
import type { CommissionLogInput, CommissionWeek } from "@/lib/content/types";
import type { IncomeCategory } from "@/lib/income/types";
import { fmtOncallRange } from "@/lib/oncall/format";
import type { UserSavingsAccount } from "@/lib/savings/types";

type Props = {
  /** Null logs a new week. */
  week: CommissionWeek | null;
  /** Any day in the week offered for a new entry. */
  defaultDay: string;
  today: string;
  accounts: UserSavingsAccount[];
  categories: IncomeCategory[];
  onSave: (input: CommissionLogInput) => Promise<void>;
  onDelete: () => void;
  onClose: () => void;
};

export function CommissionWeekModal({
  week,
  defaultDay,
  today,
  accounts,
  categories,
  onSave,
  onDelete,
  onClose,
}: Props) {
  const [day, setDay] = useState(week?.weekStart ?? defaultDay);
  const [amount, setAmount] = useState(week ? String(week.amount) : "");
  const [note, setNote] = useState(week?.note ?? "");
  const [paid, setPaid] = useState<"paid" | "unpaid">("paid");
  const [receivedOn, setReceivedOn] = useState(today);
  const [accountId, setAccountId] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const locked = Boolean(week?.savingsTransactionId);
  // A saved week's payment is recorded or undone from the table instead.
  const addsDeposit = !week && paid === "paid";
  // Accounts and categories can arrive after the form opens.
  const account = accountId || accounts[0]?.id || "";
  const category = categoryId || findContentIncomeCategory(categories)?.id || categories[0]?.id || "";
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
    if (addsDeposit) {
      if (!receivedOn) return setErr("Pick the date the money came in.");
      if (!account) return setErr("Pick the account the money went into.");
      if (!category) return setErr("Pick an income category.");
    }
    setBusy(true);
    try {
      await onSave({
        weekStart: start,
        amount: Number(amount),
        note,
        ...(addsDeposit ? { deposit: { receivedOn, accountId: account, incomeCategoryId: category } } : {}),
      });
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
          {week ? null : (
            <SegmentedControl
              label="Has Shopee paid this week?"
              value={paid}
              onChange={setPaid}
              options={[
                { value: "paid", label: "Paid" },
                { value: "unpaid", label: "Not paid yet" },
              ]}
            />
          )}
          {addsDeposit ? (
            <>
              <label className="oncall-field">
                <span className="oncall-lbl">Received on</span>
                <input type="date" value={receivedOn} onChange={(e) => setReceivedOn(e.target.value)} />
              </label>
              <DepositFields
                accounts={accounts}
                categories={categories}
                account={account}
                category={category}
                onAccount={setAccountId}
                onCategory={setCategoryId}
              />
              <p className="oncall-hint">Saving adds this amount as a deposit to your account and income.</p>
            </>
          ) : null}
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
