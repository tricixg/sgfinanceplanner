"use client";

import { useState } from "react";
import { fetchJson } from "@/lib/fetch-json";
import { useFinancialAccounts } from "@/hooks/useFinancialAccounts";
import { useSubmitKey } from "@/hooks/useSubmitKey";
import { DecimalTextInput } from "@/components/DecimalInput";
import { dispatchDomainEvent } from "@/lib/events/domain-events";
import { prefillSpentAt } from "@/lib/recurring/prefill";
import type { TaxDueRow } from "@/lib/tax/types";

type Props = {
  row: TaxDueRow;
  /** Expense budget categories (fixed / spend) to log the payment under. */
  categories: string[];
  onSuccess: () => void | Promise<void>;
  onCancel: () => void;
};

export function taxInstalmentLabel(row: Pick<TaxDueRow, "yearOfAssessment" | "seq" | "count">) {
  return row.count > 1
    ? `Income tax YA ${row.yearOfAssessment} (${row.seq}/${row.count})`
    : `Income tax YA ${row.yearOfAssessment}`;
}

/** Records one instalment as an expense in the chosen budget category. */
export function TaxPaymentForm({ row, categories, onSuccess, onCancel }: Props) {
  const submitKey = useSubmitKey();
  const { accounts } = useFinancialAccounts();
  const [amount, setAmount] = useState(String(row.amount));
  const [spentAt, setSpentAt] = useState(prefillSpentAt(row.dueMonth, row.deductionDay));
  const [financialAccountId, setFinancialAccountId] = useState(
    row.defaultFinancialAccountId ?? ""
  );
  const matched = categories.find(
    (c) => c.trim().toLowerCase() === row.budgetCategory.trim().toLowerCase()
  );
  const [category, setCategory] = useState(matched ?? "");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState("");
  const fallbackNote = taxInstalmentLabel(row);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const amt = parseFloat(amount);
    if (!amt || amt <= 0) {
      setMsg("Enter a valid amount");
      return;
    }
    if (!category) {
      setMsg("Pick a budget category");
      return;
    }
    setSaving(true);
    setMsg("");
    try {
      const body: Record<string, unknown> = {
        amount: amt,
        category,
        spentAt,
        note: note.trim() || fallbackNote,
        taxInstalmentId: row.instalmentId,
      };
      if (financialAccountId) body.financialAccountId = financialAccountId;
      body.clientRequestId = submitKey.keyFor(body);
      const { res, data } = await fetchJson<{ error?: string; item?: { id?: string } }>(
        "/api/expenses",
        {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }
      );
      if (!res.ok) throw new Error(data.error ?? "Failed to record payment");
      submitKey.reset();
      console.info("[TaxPaymentForm] ok", {
        ya: row.yearOfAssessment,
        seq: row.seq,
        spentAt,
      });
      dispatchDomainEvent([
        "expense:changed",
        "tax:changed",
        "recurring:changed",
        ...(financialAccountId ? (["accounts:changed"] as const) : []),
      ]);
      await onSuccess();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Failed");
      console.error("[TaxPaymentForm] failed", err);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form className="record-recurring-payment-form" onSubmit={(e) => void submit(e)}>
      <input type="date" value={spentAt} onChange={(e) => setSpentAt(e.target.value)} required />
      <DecimalTextInput value={amount} onChange={setAmount} required />
      <select
        value={financialAccountId}
        onChange={(e) => setFinancialAccountId(e.target.value)}
        aria-label="Pay from account"
      >
        <option value="">Pay from…</option>
        {accounts.map((a) => (
          <option key={a.id} value={a.id}>
            {a.name} ({a.accountType === "credit_card" ? "card" : "cash"})
          </option>
        ))}
      </select>
      <select
        value={category}
        onChange={(e) => setCategory(e.target.value)}
        aria-label="Budget category"
      >
        <option value="">Category…</option>
        {categories.map((c) => (
          <option key={c} value={c}>
            {c}
          </option>
        ))}
      </select>
      <input
        type="text"
        placeholder={fallbackNote}
        value={note}
        onChange={(e) => setNote(e.target.value)}
      />
      <button type="submit" className="btn sm" disabled={saving}>
        {saving ? "…" : "Save"}
      </button>
      <button type="button" className="btn ghost sm" onClick={onCancel} disabled={saving}>
        Cancel
      </button>
      {msg ? <span className="note">{msg}</span> : null}
    </form>
  );
}
