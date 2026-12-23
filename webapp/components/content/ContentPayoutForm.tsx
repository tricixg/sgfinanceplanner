"use client";

import { useMemo, useState } from "react";
import { DecimalTextInput } from "@/components/DecimalInput";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { expectedSgd, findContentIncomeCategory, fmtMoney, paymentStatus } from "@/lib/content/calc";
import type { ContentJob, ContentPayoutInput, LinkableDeposit } from "@/lib/content/types";
import { fmt2 } from "@/lib/finance/helpers";
import type { IncomeCategory } from "@/lib/income/types";
import { fmtOncallDay } from "@/lib/oncall/format";
import type { UserSavingsAccount } from "@/lib/savings/types";
import { sgtTodayYmd } from "@/lib/time/sgt";

type Props = {
  jobs: ContentJob[];
  deposits: LinkableDeposit[];
  accounts: UserSavingsAccount[];
  categories: IncomeCategory[];
  /** Job ticked when the form opens. */
  initialJobId: string | null;
  onSave: (input: ContentPayoutInput) => Promise<void>;
  onCancel: () => void;
};

export function ContentPayoutForm({
  jobs,
  deposits,
  accounts,
  categories,
  initialJobId,
  onSave,
  onCancel,
}: Props) {
  // Jobs marked paid by hand are listed too, so an old deposit can be linked to them.
  const payable = useMemo(
    () =>
      jobs
        .filter((j) => !j.payoutId && ["pending", "received"].includes(paymentStatus(j)))
        .sort(
          (a, b) =>
            Number(a.received) - Number(b.received) ||
            (b.postingOn ?? b.createdOn).localeCompare(a.postingOn ?? a.createdOn)
        ),
    [jobs]
  );
  const contentCategory = findContentIncomeCategory(categories);
  const own = deposits.filter((d) => contentCategory && d.incomeCategoryId === contentCategory.id);
  const other = deposits.filter((d) => !contentCategory || d.incomeCategoryId !== contentCategory.id);

  const [mode, setMode] = useState<"new" | "link">("new");
  const [picked, setPicked] = useState<string[]>(initialJobId ? [initialJobId] : []);
  const [receivedOn, setReceivedOn] = useState(sgtTodayYmd());
  const [accountId, setAccountId] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [depositId, setDepositId] = useState("");
  const [amountText, setAmountText] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const chosen = payable.filter((j) => picked.includes(j.id));
  const expected = expectedSgd(chosen);
  const deposit = deposits.find((d) => d.id === depositId);
  // Accounts and categories can arrive after the form opens.
  const account = accountId || accounts[0]?.id || "";
  const category = categoryId || contentCategory?.id || categories[0]?.id || "";
  const amountShown = amountText ?? (chosen.length && expected !== null ? expected.toFixed(2) : "");
  const amount = mode === "link" ? deposit?.amount ?? 0 : Number(amountShown) || 0;
  const differs = chosen.length > 0 && amount > 0 && expected !== null && Math.abs(amount - expected) >= 0.005;

  const save = async () => {
    setErr("");
    if (!chosen.length) return setErr("Pick at least one job this payout covers.");
    if (mode === "link" && !deposit) return setErr("Pick the deposit to link.");
    if (mode === "new") {
      if (!receivedOn) return setErr("Pick the date the money came in.");
      if (!account) return setErr("Pick the account the money went into.");
      if (!category) return setErr("Pick an income category.");
      if (!(amount > 0)) return setErr("Enter the amount received in S$.");
    }
    setBusy(true);
    try {
      const jobIds = chosen.map((j) => j.id);
      await onSave(
        mode === "link"
          ? { jobIds, savingsTransactionId: depositId }
          : { jobIds, receivedOn, amount, accountId: account, incomeCategoryId: category }
      );
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to record the payout");
    } finally {
      setBusy(false);
    }
  };

  const depositOption = (d: LinkableDeposit) => (
    <option key={d.id} value={d.id}>
      {fmtOncallDay(d.receivedOn)} · {fmt2(d.amount)}
      {d.note ? ` · ${d.note.slice(0, 40)}` : ""}
    </option>
  );

  return (
    <div className="card content-payout">
      <h3>Record a payout</h3>
      <SegmentedControl
        label="How to record this payout"
        value={mode}
        onChange={setMode}
        options={[
          { value: "new", label: "Add a deposit" },
          { value: "link", label: "Link one already in the app", compact: "Link existing" },
        ]}
      />

      <fieldset className="content-pick">
        <legend className="oncall-lbl">Which jobs does it cover?</legend>
        {payable.length === 0 ? <span className="oncall-hint">No jobs with a fee are waiting to be paid.</span> : null}
        {payable.map((j) => (
          <label key={j.id} className="oncall-check">
            <input
              type="checkbox"
              checked={picked.includes(j.id)}
              onChange={(e) =>
                setPicked((prev) => (e.target.checked ? [...prev, j.id] : prev.filter((x) => x !== j.id)))
              }
            />
            <span>
              {j.name} · {fmtMoney(j.fee ?? 0, j.currency)}
              {j.received ? <span className="oncall-hint"> Marked paid, no deposit linked</span> : null}
            </span>
          </label>
        ))}
      </fieldset>

      {mode === "link" ? (
        <label className="oncall-field">
          <span className="oncall-lbl">Deposit</span>
          <select value={depositId} onChange={(e) => setDepositId(e.target.value)}>
            <option value="">Pick a deposit</option>
            {own.length ? <optgroup label={contentCategory!.name}>{own.map(depositOption)}</optgroup> : null}
            {other.length ? <optgroup label="Other income">{other.map(depositOption)}</optgroup> : null}
          </select>
          <span className="oncall-hint">Linking adds no money. Your balances and income stay the same.</span>
        </label>
      ) : (
        <div className="content-row">
          <label className="oncall-field">
            <span className="oncall-lbl">Received on</span>
            <input type="date" value={receivedOn} onChange={(e) => setReceivedOn(e.target.value)} />
          </label>
          <label className="oncall-field">
            <span className="oncall-lbl">Amount received (S$)</span>
            <DecimalTextInput value={amountShown} onChange={setAmountText} />
          </label>
          <label className="oncall-field">
            <span className="oncall-lbl">Deposit to</span>
            <select value={account} onChange={(e) => setAccountId(e.target.value)}>
              {accounts.length === 0 ? <option value="">No accounts yet. Add one on Cash Accounts</option> : null}
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </label>
          <label className="oncall-field">
            <span className="oncall-lbl">Income category</span>
            <select value={category} onChange={(e) => setCategoryId(e.target.value)}>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}

      {differs ? (
        <p className="content-warn">
          {fmt2(amount)} doesn&apos;t match the {fmt2(expected!)} these jobs should pay. You can still save it.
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
          {busy ? "Saving…" : "Save payout"}
        </button>
      </div>
    </div>
  );
}
