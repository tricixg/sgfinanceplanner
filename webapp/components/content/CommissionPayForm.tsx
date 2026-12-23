"use client";

import { useState } from "react";
import { DecimalTextInput } from "@/components/DecimalInput";
import { DepositFields } from "@/components/content/DepositFields";
import { findContentIncomeCategory } from "@/lib/content/calc";
import { addDays, commissionStatus, sumCommission } from "@/lib/content/commission";
import type { CommissionPaymentInput, CommissionWeek } from "@/lib/content/types";
import { fmt2 } from "@/lib/finance/helpers";
import type { IncomeCategory } from "@/lib/income/types";
import { fmtOncallRange } from "@/lib/oncall/format";
import type { UserSavingsAccount } from "@/lib/savings/types";

type Props = {
  weeks: CommissionWeek[];
  accounts: UserSavingsAccount[];
  categories: IncomeCategory[];
  initialWeek: CommissionWeek;
  today: string;
  onSave: (input: CommissionPaymentInput) => Promise<void>;
  onCancel: () => void;
};

export function CommissionPayForm({
  weeks,
  accounts,
  categories,
  initialWeek,
  today,
  onSave,
  onCancel,
}: Props) {
  const payable = weeks
    .filter((w) => commissionStatus(w) !== "paid")
    .sort((a, b) => b.weekStart.localeCompare(a.weekStart));
  const contentCategory = findContentIncomeCategory(categories);

  const [picked, setPicked] = useState<string[]>([initialWeek.id]);
  const [receivedOn, setReceivedOn] = useState(initialWeek.receivedOn ?? today);
  const [accountId, setAccountId] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [amountText, setAmountText] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const chosen = payable.filter((w) => picked.includes(w.id));
  const expected = sumCommission(chosen);
  // Accounts and categories can arrive after the form opens.
  const account = accountId || accounts[0]?.id || "";
  const category = categoryId || contentCategory?.id || categories[0]?.id || "";
  const amountShown = amountText ?? (chosen.length ? expected.toFixed(2) : "");
  const amount = Number(amountShown) || 0;
  const differs = chosen.length > 0 && amount > 0 && Math.abs(amount - expected) >= 0.005;

  const save = async () => {
    setErr("");
    if (!chosen.length) return setErr("Pick at least one week this payment covers.");
    if (!receivedOn) return setErr("Pick the date the money came in.");
    if (!account) return setErr("Pick the account the money went into.");
    if (!category) return setErr("Pick an income category.");
    if (!(amount > 0)) return setErr("Enter the amount received in S$.");
    setBusy(true);
    try {
      await onSave({
        weekIds: chosen.map((w) => w.id),
        receivedOn,
        amount,
        accountId: account,
        incomeCategoryId: category,
      });
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to record the payment");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card content-payout">
      <h3>Record a commission payment</h3>
      <fieldset className="content-pick">
        <legend className="oncall-lbl">Which weeks does it cover?</legend>
        {payable.map((w) => (
          <label key={w.id} className="oncall-check">
            <input
              type="checkbox"
              checked={picked.includes(w.id)}
              onChange={(e) =>
                setPicked((prev) => (e.target.checked ? [...prev, w.id] : prev.filter((x) => x !== w.id)))
              }
            />
            <span>
              {fmtOncallRange(w.weekStart, addDays(w.weekStart, 6))} · {fmt2(w.amount)}
            </span>
          </label>
        ))}
      </fieldset>
      <div className="content-row">
        <label className="oncall-field">
          <span className="oncall-lbl">Received on</span>
          <input type="date" value={receivedOn} onChange={(e) => setReceivedOn(e.target.value)} />
        </label>
        <label className="oncall-field">
          <span className="oncall-lbl">Amount received (S$)</span>
          <DecimalTextInput value={amountShown} onChange={setAmountText} />
        </label>
        <DepositFields
          accounts={accounts}
          categories={categories}
          account={account}
          category={category}
          onAccount={setAccountId}
          onCategory={setCategoryId}
        />
      </div>
      {differs ? (
        <p className="content-warn">
          {fmt2(amount)} doesn&apos;t match the {fmt2(expected)} for these weeks. You can still save it.
        </p>
      ) : null}
      {err ? (
        <p className="pin-error" role="alert">
          {err}
        </p>
      ) : null}
      <div className="toolbar content-modal-actions">
        <button type="button" className="btn ghost" disabled={busy} onClick={onCancel}>
          Cancel
        </button>
        <button type="button" className="btn" disabled={busy || !chosen.length} onClick={() => void save()}>
          {busy ? "Saving…" : "Save payment"}
        </button>
      </div>
    </div>
  );
}
