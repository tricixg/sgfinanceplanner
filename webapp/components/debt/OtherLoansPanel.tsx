"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { DashboardState } from "@/lib/types";
import {
  NO_BT_DEPOSIT,
  type OtherLoan,
  type OtherLoanType,
} from "@/lib/other-loans/types";
import type { OtherLoanPaymentRow } from "@/lib/other-loans/payment-history";
import { creditCardLabel, ensureCreditCardIds } from "@/lib/finance/card-linking";
import { fmt2 } from "@/lib/finance/helpers";
import { fetchJson } from "@/lib/fetch-json";
import { useFinancialAccounts } from "@/hooks/useFinancialAccounts";
import { useDomainLoadError } from "@/hooks/useDomainLoadError";
import { dispatchDomainEvent } from "@/lib/events/domain-events";
import { DecimalInput, DecimalTextInput } from "@/components/DecimalInput";
import { ConfirmDeleteModal } from "@/components/ConfirmDeleteModal";

type Props = {
  state: DashboardState;
  setState: (s: DashboardState | ((p: DashboardState) => DashboardState)) => void;
  editing: boolean;
  saveRequestToken?: number;
  onSaved: (msg: string) => void;
  onError: (msg: string) => void;
};

function fmtDate(ymd: string): string {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-SG", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function fmtPaymentWhen(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-SG", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Singapore",
  });
}

function OtherLoanHistoryTable({
  loanId,
  onChanged,
}: {
  loanId: string;
  onChanged: () => Promise<void>;
}) {
  const [payments, setPayments] = useState<OtherLoanPaymentRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<OtherLoanPaymentRow | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const { res, data } = await fetchJson<{
        payments?: OtherLoanPaymentRow[];
        error?: string;
      }>(`/api/other-loans/${loanId}/payments`, { credentials: "include" });

      if (!res.ok) throw new Error(data.error ?? "Failed to load transaction history");
      setPayments(data.payments ?? []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load transaction history");
    } finally {
      setLoading(false);
    }
  }, [loanId]);

  useEffect(() => {
    if (!loanId) {
      setPayments([]);
      setLoading(false);
      return;
    }
    void load();
  }, [loanId, load]);

  const remove = async (p: OtherLoanPaymentRow) => {
    setDeletingId(p.id);
    try {
      const recordType = p.expenseId ? "expense" : "savings";
      const targetId = p.expenseId ?? p.id;
      const { res, data } = await fetchJson<{ error?: string }>(
        `/api/transactions/${recordType}/${targetId}`,
        { method: "DELETE", credentials: "include" }
      );
      if (!res.ok) throw new Error(data.error ?? "Failed to delete");
      await load();
      await onChanged();
    } catch (e) {
      alert(e instanceof Error ? e.message : "Failed to delete");
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="other-loan-pay-history">
      {pendingDelete ? (
        <ConfirmDeleteModal
          message={`Delete this ${pendingDelete.kind === "deposit" ? "draw-down" : "payment"} of ${fmt2(pendingDelete.amount)} and reverse the loan balance?`}
          busy={deletingId === pendingDelete.id}
          onCancel={() => setPendingDelete(null)}
          onConfirm={() => void remove(pendingDelete).then(() => setPendingDelete(null))}
        />
      ) : null}
      <h4 className="other-loan-pay-history-title">Transaction history</h4>
      {loading ? (
        <p className="note">Loading…</p>
      ) : error ? (
        <p className="note" style={{ color: "var(--rust)" }}>
          {error}
        </p>
      ) : payments.length === 0 ? (
        <p className="note" style={{ fontStyle: "italic" }}>
          No transactions recorded yet.
        </p>
      ) : (
        <div className="table-scroll">
          <table className="other-loan-pay-history-table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Type</th>
                <th className="num">Amount</th>
                <th>Account</th>
                <th>Notes</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {payments.map((p) => (
                <tr key={p.id}>
                  <td>{fmtPaymentWhen(p.occurredAt)}</td>
                  <td>{p.kind === "deposit" ? "Draw-down" : "Payment"}</td>
                  <td className="num">{fmt2(p.amount)}</td>
                  <td>{p.accountName}</td>
                  <td>{p.note || "—"}</td>
                  <td>
                    <button
                      type="button"
                      className="btn del sm"
                      onClick={() => setPendingDelete(p)}
                      disabled={deletingId === p.id}
                    >
                      {deletingId === p.id ? "…" : "del"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function defaultOtherLoan(loanType: OtherLoanType): OtherLoan {
  if (loanType === "balance_transfer") {
    return {
      name: "New balance transfer",
      loanType: "balance_transfer",
      principal: 0,
      outstanding: 0,
      interestRateApr: 0,
      feesPaid: 0,
      monthly: 0,
      amountPaid: 0,
    };
  }
  return {
    name: "New personal loan",
    loanType: "personal",
    principal: 0,
    outstanding: 0,
    interestRateApr: 0,
    feesPaid: 0,
    monthly: 0,
    amountPaid: 0,
  };
}

function OtherLoanPayModal({
  loan,
  onClose,
  onPaid,
  onLoanChanged,
}: {
  loan: OtherLoan;
  onClose: () => void;
  onPaid: () => Promise<void>;
  onLoanChanged: () => Promise<void>;
}) {
  const { accounts } = useFinancialAccounts();
  const cashAccounts = accounts.filter((a) => a.accountType === "cash");
  const [amount, setAmount] = useState(String(loan.outstanding));
  // A BT's default account is the card it's billed to, which can't fund a cash payment.
  const [financialAccountId, setFinancialAccountId] = useState(
    cashAccounts.find((a) => a.id === loan.defaultFinancialAccountId)?.id ??
      cashAccounts[0]?.id ??
      ""
  );
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState("");

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const amt = parseFloat(amount);
    if (!amt || amt <= 0) {
      setMsg("Enter a valid amount");
      return;
    }
    setSaving(true);
    setMsg("");
    try {
      const { res, data } = await fetchJson<{ error?: string }>(
        `/api/other-loans/${loan.id}/pay`,
        {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            amount: amt,
            ...(financialAccountId ? { financialAccountId } : {}),
            ...(note.trim() ? { note: note.trim() } : {}),
          }),
        }
      );
      if (!res.ok) throw new Error(data.error ?? "Payment failed");
      await onPaid();
      onClose();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Payment failed");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true">
      <div className="card modal-panel" style={{ maxWidth: 520 }}>
        <h3>Pay personal loan</h3>
        <p className="note">
          {loan.name} · outstanding {fmt2(loan.outstanding)}
          {loan.amountPaid > 0 ? ` · paid ${fmt2(loan.amountPaid)}` : ""}
        </p>

        {loan.id ? (
          <OtherLoanHistoryTable loanId={loan.id} onChanged={onLoanChanged} />
        ) : null}

        <hr style={{ margin: "16px 0" }} />

        <form onSubmit={(e) => void submit(e)}>
          <fieldset disabled={saving} style={{ border: 0, margin: 0, padding: 0 }}>
            <label>
              Amount (SGD)
              <DecimalTextInput value={amount} onChange={setAmount} required />
            </label>
            <label>
              Pay from (cash)
              <select
                value={financialAccountId}
                onChange={(e) => setFinancialAccountId(e.target.value)}
              >
                <option value="">— No account (record only) —</option>
                {cashAccounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Notes (optional)
              <input
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="e.g. partial repayment"
              />
            </label>
          </fieldset>
          {msg && <p className="note" style={{ color: "var(--rust)" }}>{msg}</p>}
          <div className="toolbar">
            <button type="button" className="btn ghost sm" onClick={onClose} disabled={saving}>
              Cancel
            </button>
            <button type="submit" className="btn sm" disabled={saving}>
              {saving ? "Saving…" : "Record payment"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function OtherLoanAddModal({
  loan,
  onClose,
  onAdded,
  onLoanChanged,
}: {
  loan: OtherLoan;
  onClose: () => void;
  onAdded: () => Promise<void>;
  onLoanChanged: () => Promise<void>;
}) {
  const { accounts } = useFinancialAccounts();
  const cashAccounts = accounts.filter((a) => a.accountType === "cash");
  const [amount, setAmount] = useState("");
  const [financialAccountId, setFinancialAccountId] = useState(
    loan.defaultFinancialAccountId ?? ""
  );
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState("");

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const amt = parseFloat(amount);
    if (!amt || amt <= 0) {
      setMsg("Enter a valid amount");
      return;
    }
    setSaving(true);
    setMsg("");
    try {
      const { res, data } = await fetchJson<{ error?: string }>(
        `/api/other-loans/${loan.id}/add`,
        {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            amount: amt,
            ...(financialAccountId ? { financialAccountId } : {}),
            ...(note.trim() ? { note: note.trim() } : {}),
          }),
        }
      );
      if (!res.ok) throw new Error(data.error ?? "Failed to record draw-down");
      await onAdded();
      onClose();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Failed to record draw-down");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true">
      <div className="card modal-panel" style={{ maxWidth: 520 }}>
        <h3>Add to loan</h3>
        <p className="note">
          {loan.name} · outstanding {fmt2(loan.outstanding)}
        </p>

        {loan.id ? (
          <OtherLoanHistoryTable loanId={loan.id} onChanged={onLoanChanged} />
        ) : null}

        <hr style={{ margin: "16px 0" }} />

        <form onSubmit={(e) => void submit(e)}>
          <fieldset disabled={saving} style={{ border: 0, margin: 0, padding: 0 }}>
            <label>
              Amount (SGD)
              <DecimalTextInput value={amount} onChange={setAmount} required />
            </label>
            <label>
              Deposit into (cash account, optional)
              <select
                value={financialAccountId}
                onChange={(e) => setFinancialAccountId(e.target.value)}
              >
                <option value="">— No account (record only) —</option>
                {cashAccounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Notes (optional)
              <input
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="e.g. top-up from bank"
              />
            </label>
          </fieldset>
          {msg && <p className="note" style={{ color: "var(--rust)" }}>{msg}</p>}
          <div className="toolbar">
            <button type="button" className="btn ghost sm" onClick={onClose} disabled={saving}>
              Cancel
            </button>
            <button type="submit" className="btn sm" disabled={saving}>
              {saving ? "Saving…" : "Record draw-down"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function isUnsavedBtMissingDeposit(loan: OtherLoan): boolean {
  return (
    loan.loanType === "balance_transfer" &&
    !loan.id &&
    loan.principal > 0 &&
    !loan.depositFinancialAccountId
  );
}

function BtDepositCell({
  loan,
  accounts,
  disabled,
  onChange,
}: {
  loan: OtherLoan;
  accounts: { id: string; name: string; accountType: string }[];
  disabled?: boolean;
  onChange: (id: string | undefined) => void;
}) {
  if (loan.id) {
    return (
      <span className="note">{loan.principalTrackedOnCard ? "Posted to card" : "—"}</span>
    );
  }
  return (
    <select
      value={loan.depositFinancialAccountId ?? ""}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value || undefined)}
      aria-label="Deposit BT funds into"
      title="Cash account the balance transfer funds are paid into. The BT amount is also recorded as spend on the source card."
    >
      <option value="">Deposit into…</option>
      {accounts
        .filter((a) => a.accountType === "cash")
        .map((a) => (
          <option key={a.id} value={a.id}>
            {a.name}
          </option>
        ))}
      <option value={NO_BT_DEPOSIT}>No deposit (not paid to cash)</option>
    </select>
  );
}

function PayFromSelect({
  value,
  accounts,
  disabled,
  onChange,
}: {
  value: string;
  accounts: { id: string; name: string }[];
  disabled?: boolean;
  onChange: (id: string | undefined) => void;
}) {
  return (
    <select
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value || undefined)}
      aria-label="Default pay-from account"
    >
      <option value="">Pay from…</option>
      {accounts.map((a) => (
        <option key={a.id} value={a.id}>
          {a.name}
        </option>
      ))}
    </select>
  );
}

/** Card a BT (and its one-time charge) is billed to; defaults to the source card. */
function BilledToCardSelect({
  value,
  accounts,
  disabled,
  onChange,
}: {
  value: string;
  accounts: { id: string; name: string; accountType: string }[];
  disabled?: boolean;
  onChange: (id: string | undefined) => void;
}) {
  const cards = accounts.filter((a) => a.accountType === "credit_card");
  // Keep an older non-card choice visible so it isn't silently replaced.
  const legacy = value && !cards.some((a) => a.id === value)
    ? accounts.find((a) => a.id === value)
    : undefined;
  return (
    <select
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value || undefined)}
      aria-label="Card the balance transfer is billed to"
    >
      <option value="">Same as source card</option>
      {cards.map((a) => (
        <option key={a.id} value={a.id}>
          {a.name}
        </option>
      ))}
      {legacy ? (
        <option value={legacy.id}>{legacy.name} (not a card)</option>
      ) : null}
    </select>
  );
}

export function OtherLoansPanel({
  state,
  setState,
  editing,
  saveRequestToken = 0,
  onSaved,
  onError,
}: Props) {
  const cardsWithIds = ensureCreditCardIds(state.creditCards);
  const { accounts } = useFinancialAccounts();
  const loans = useMemo(() => state.otherLoans ?? [], [state.otherLoans]);
  const [payLoan, setPayLoan] = useState<OtherLoan | null>(null);
  const [addLoanModal, setAddLoanModal] = useState<OtherLoan | null>(null);
  const [saving, setSaving] = useState(false);
  const loadError = useDomainLoadError("otherLoans").error;
  // Loans removed in this edit: the only ones the save may delete. The draft lives in shared
  // state, so it can't be compared with the loaded list. Cleared when an edit starts.
  const removedLoanIdsRef = useRef<string[]>([]);
  useEffect(() => {
    if (editing) removedLoanIdsRef.current = [];
  }, [editing]);

  const indexedLoans = useMemo(
    () => loans.map((loan, index) => ({ loan, index })),
    [loans]
  );
  const balanceTransfers = useMemo(
    () => indexedLoans.filter(({ loan }) => loan.loanType === "balance_transfer"),
    [indexedLoans]
  );
  const personalLoans = useMemo(
    () => indexedLoans.filter(({ loan }) => loan.loanType === "personal"),
    [indexedLoans]
  );
  const activePersonalLoans = personalLoans.filter(({ loan }) => !loan.paidAt);

  const patchLoan = (i: number, patch: Partial<OtherLoan>) => {
    setState((prev) => ({
      ...prev,
      otherLoans: (prev.otherLoans ?? []).map((l, j) =>
        j === i ? { ...l, ...patch } : l
      ),
    }));
  };

  const addLoan = (loanType: OtherLoanType) => {
    setState((prev) => ({
      ...prev,
      otherLoans: [...(prev.otherLoans ?? []), defaultOtherLoan(loanType)],
    }));
    console.info("[OtherLoansPanel] added loan draft", { loanType });
  };

  const removeLoan = (i: number) => {
    const id = loans[i]?.id;
    if (id) removedLoanIdsRef.current.push(id);
    setState((prev) => ({
      ...prev,
      otherLoans: (prev.otherLoans ?? []).filter((_, j) => j !== i),
    }));
  };

  const saveOtherLoans = async () => {
    if (loadError) {
      onError("Your loans didn't load, so they can't be saved. Reload and try again.");
      return;
    }
    const missingDeposit = loans.find(isUnsavedBtMissingDeposit);
    if (missingDeposit) {
      onError(`Choose where the funds for "${missingDeposit.name}" are deposited`);
      return;
    }
    setSaving(true);
    try {
      const { res, data } = await fetchJson<{ otherLoans?: OtherLoan[]; error?: string }>(
        "/api/other-loans",
        {
          method: "PUT",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ otherLoans: loans, deletedIds: removedLoanIdsRef.current }),
        }
      );
      if (!res.ok) throw new Error(data.error ?? "Failed to save");
      setState((prev) => ({ ...prev, otherLoans: data.otherLoans ?? loans }));
      dispatchDomainEvent(["otherLoans:changed", "expense:changed", "cards:changed"]);
      onSaved("Other loans saved");
    } catch (e) {
      onError(e instanceof Error ? e.message : "Failed to save");
    } finally {
      setSaving(false);
    }
  };

  useEffect(() => {
    if (saveRequestToken <= 0) return;
    void saveOtherLoans();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saveRequestToken]);

  const reloadAfterPay = async () => {
    const { res, data } = await fetchJson<{ otherLoans?: OtherLoan[] }>(
      "/api/other-loans",
      { credentials: "include" }
    );
    if (res.ok) {
      setState((prev) => ({ ...prev, otherLoans: data.otherLoans ?? [] }));
      dispatchDomainEvent(["otherLoans:changed", "expense:changed", "cards:changed"]);
    }
    onSaved("Payment recorded");
  };

  const reloadAfterAdd = async () => {
    const { res, data } = await fetchJson<{ otherLoans?: OtherLoan[] }>(
      "/api/other-loans",
      { credentials: "include" }
    );
    if (res.ok) {
      setState((prev) => ({ ...prev, otherLoans: data.otherLoans ?? [] }));
      dispatchDomainEvent(["otherLoans:changed", "cards:changed"]);
    }
    onSaved("Draw-down recorded");
  };

  const refreshLoansOnly = async () => {
    const { res, data } = await fetchJson<{ otherLoans?: OtherLoan[] }>(
      "/api/other-loans",
      { credentials: "include" }
    );
    if (res.ok) {
      const next = data.otherLoans ?? [];
      setState((prev) => ({ ...prev, otherLoans: next }));
      setPayLoan((prev) => (prev ? (next.find((l) => l.id === prev.id) ?? prev) : prev));
      setAddLoanModal((prev) => (prev ? (next.find((l) => l.id === prev.id) ?? prev) : prev));
      dispatchDomainEvent(["otherLoans:changed", "expense:changed", "cards:changed"]);
    }
    onSaved("Transaction deleted");
  };

  const renderBalanceTransferEditRows = () => {
    if (balanceTransfers.length === 0) {
      return (
        <p className="note" style={{ fontStyle: "italic" }}>
          No balance transfers yet.
        </p>
      );
    }
    return balanceTransfers.map(({ loan: l, index: i }) => (
      <div className="editrow other-loans-bt" key={l.id ?? `bt-draft-${i}`}>
        <input
          type="text"
          value={l.name}
          onChange={(e) => patchLoan(i, { name: e.target.value })}
        />
        <select
          value={l.sourceCreditCardId ?? ""}
          onChange={(e) =>
            patchLoan(i, {
              sourceCreditCardId: e.target.value || undefined,
            })
          }
        >
          <option value="">— Source card —</option>
          {cardsWithIds.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <DecimalInput
          value={l.principal}
          step={0.01}
          disabled={saving}
          onChange={(v) => patchLoan(i, { principal: v, outstanding: v })}
        />
        <DecimalInput
          value={l.outstanding}
          step={0.01}
          disabled={saving}
          onChange={(v) => patchLoan(i, { outstanding: v })}
        />
        <DecimalInput
          value={l.interestRateApr}
          step={0.01}
          disabled={saving}
          onChange={(v) => patchLoan(i, { interestRateApr: v })}
        />
        <input
          type="date"
          value={l.dueDate ?? ""}
          onChange={(e) => patchLoan(i, { dueDate: e.target.value || undefined })}
        />
        <input
          type="date"
          value={l.btStartDate ?? ""}
          onChange={(e) => patchLoan(i, { btStartDate: e.target.value || undefined })}
        />
        <DecimalInput
          value={l.financeCharge ?? 0}
          step={0.01}
          disabled={saving}
          onChange={(v) => patchLoan(i, { financeCharge: v })}
        />
        <DecimalInput
          value={l.tenureMonths ?? 0}
          step={1}
          disabled={saving}
          onChange={(v) => patchLoan(i, { tenureMonths: v || undefined })}
        />
        <BilledToCardSelect
          value={l.defaultFinancialAccountId ?? ""}
          accounts={accounts}
          disabled={saving}
          onChange={(id) => patchLoan(i, { defaultFinancialAccountId: id })}
        />
        <BtDepositCell
          loan={l}
          accounts={accounts}
          disabled={saving}
          onChange={(id) => patchLoan(i, { depositFinancialAccountId: id })}
        />
        <button
          type="button"
          className="btn del sm"
          onClick={() => removeLoan(i)}
          disabled={saving}
        >
          del
        </button>
      </div>
    ));
  };

  const renderPersonalLoanEditRows = () => {
    if (personalLoans.length === 0) {
      return (
        <p className="note" style={{ fontStyle: "italic" }}>
          No personal loans yet.
        </p>
      );
    }
    return personalLoans.map(({ loan: l, index: i }) => (
      <div className="editrow other-loans-personal" key={l.id ?? `personal-draft-${i}`}>
        <input
          type="text"
          value={l.name}
          onChange={(e) => patchLoan(i, { name: e.target.value })}
        />
        <DecimalInput
          value={l.principal}
          step={0.01}
          disabled={saving}
          onChange={(v) => patchLoan(i, { principal: v, outstanding: v })}
        />
        <DecimalInput
          value={l.outstanding}
          step={0.01}
          disabled={saving}
          onChange={(v) => patchLoan(i, { outstanding: v })}
        />
        <DecimalInput
          value={l.interestRateApr}
          step={0.01}
          disabled={saving}
          onChange={(v) => patchLoan(i, { interestRateApr: v })}
        />
        <input
          type="date"
          value={l.dueDate ?? ""}
          onChange={(e) => patchLoan(i, { dueDate: e.target.value || undefined })}
        />
        <DecimalInput
          value={l.tenureMonths ?? 0}
          step={1}
          disabled={saving}
          onChange={(v) => patchLoan(i, { tenureMonths: v || undefined })}
        />
        <DecimalInput
          value={l.feesPaid}
          step={0.01}
          disabled={saving}
          onChange={(v) => patchLoan(i, { feesPaid: v })}
        />
        <DecimalInput
          value={l.monthly}
          step={0.01}
          disabled={saving}
          onChange={(v) => patchLoan(i, { monthly: v })}
        />
        <PayFromSelect
          value={l.defaultFinancialAccountId ?? ""}
          accounts={accounts}
          disabled={saving}
          onChange={(id) => patchLoan(i, { defaultFinancialAccountId: id })}
        />
        <label
          className="note"
          style={{ display: "flex", alignItems: "center", gap: 4, margin: 0 }}
          title="Outstanding still shown here; omitted from ME net worth only"
        >
          <input
            type="checkbox"
            checked={Boolean(l.excludeFromNetWorth)}
            onChange={(e) => patchLoan(i, { excludeFromNetWorth: e.target.checked })}
          />
          Exclude
        </label>
        <button
          type="button"
          className="btn del sm"
          onClick={() => removeLoan(i)}
          disabled={saving}
        >
          del
        </button>
      </div>
    ));
  };

  const activeBalanceTransfers = balanceTransfers.filter(({ loan }) => !loan.paidAt);
  const archivedBalanceTransfers = balanceTransfers.filter(({ loan }) => loan.paidAt);
  const archivedPersonalLoans = personalLoans.filter(({ loan }) => loan.paidAt);

  const hasAnyActive = activeBalanceTransfers.length > 0 || activePersonalLoans.length > 0;
  const hasAnyArchived = archivedBalanceTransfers.length > 0 || archivedPersonalLoans.length > 0;

  return (
    <>
      {editing ? (
        <div className="card">
          <section className="other-loans-section">
            <h3 className="other-loans-section-title">Balance transfers</h3>
            <div className="table-scroll">
              <fieldset disabled={saving} style={{ border: 0, margin: 0, padding: 0 }}>
                <div className="editrow head other-loans-bt">
                  <span>Name</span>
                  <span>Source card</span>
                  <span>Principal</span>
                  <span>Outstanding</span>
                  <span>Interest %</span>
                  <span>Due date</span>
                  <span>BT start</span>
                  <span>BT charge</span>
                  <span>Tenure (mo)</span>
                  <span>Billed to card</span>
                  <span>Deposit into</span>
                  <span></span>
                </div>
                {renderBalanceTransferEditRows()}
              </fieldset>
            </div>
            <div className="toolbar" style={{ marginTop: 8 }}>
              <button
                type="button"
                className="btn ghost sm"
                onClick={() => addLoan("balance_transfer")}
                disabled={saving}
              >
                + Add balance transfer
              </button>
            </div>
          </section>

          <section className="other-loans-section">
            <h3 className="other-loans-section-title">Personal loans</h3>
            <div className="table-scroll">
              <fieldset disabled={saving} style={{ border: 0, margin: 0, padding: 0 }}>
                <div className="editrow head other-loans-personal">
                  <span>Name</span>
                  <span>Principal</span>
                  <span>Outstanding</span>
                  <span>Interest %</span>
                  <span>Due date</span>
                  <span>Tenure (mo)</span>
                  <span>Fees paid</span>
                  <span>Monthly</span>
                  <span>Pay from</span>
                  <span>Net worth</span>
                  <span></span>
                </div>
                {renderPersonalLoanEditRows()}
              </fieldset>
            </div>
            <div className="toolbar" style={{ marginTop: 8 }}>
              <button
                type="button"
                className="btn ghost sm"
                onClick={() => addLoan("personal")}
                disabled={saving}
              >
                + Add personal loan
              </button>
            </div>
          </section>
        </div>
      ) : !hasAnyActive && !hasAnyArchived ? (
        <p className="note" style={{ fontStyle: "italic" }}>
          No other loans. Click Edit to add balance transfers or personal loans.
        </p>
      ) : (
        <>
          {activeBalanceTransfers.length > 0 ? (
            <section className="other-loans-section card table-scroll">
              <h3 className="other-loans-section-title">Balance transfers</h3>
              <table className="other-loans-table other-loans-table-bt">
                <thead>
                  <tr>
                    <th>Loan</th>
                    <th>Source card</th>
                    <th>Due</th>
                    <th>BT start</th>
                    <th className="num">BT charge</th>
                    <th className="num">Tenure</th>
                    <th className="num">Principal</th>
                    <th className="num">Outstanding</th>
                    <th className="num">Interest %</th>
                  </tr>
                </thead>
                <tbody>
                  {activeBalanceTransfers.map(({ loan: l }) => (
                    <tr key={l.id ?? l.name}>
                      <td>{l.name}</td>
                      <td>{creditCardLabel(cardsWithIds, l.sourceCreditCardId)}</td>
                      <td>{l.dueDate ? fmtDate(l.dueDate) : "—"}</td>
                      <td>{l.btStartDate ? fmtDate(l.btStartDate) : "—"}</td>
                      <td className="num">{fmt2(l.financeCharge ?? 0)}</td>
                      <td className="num">{l.tenureMonths ? `${l.tenureMonths} mo` : "—"}</td>
                      <td className="num">{fmt2(l.principal)}</td>
                      <td className="num">{fmt2(l.outstanding)}</td>
                      <td className="num">{l.interestRateApr.toFixed(2)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          ) : null}

          {activePersonalLoans.length > 0 ? (
            <section className="other-loans-section card table-scroll">
              <h3 className="other-loans-section-title">Personal loans</h3>
              <table className="other-loans-table other-loans-table-personal">
                <thead>
                  <tr>
                    <th>Loan</th>
                    <th>Due</th>
                    <th className="num">Tenure</th>
                    <th className="num">Principal</th>
                    <th className="num">Outstanding</th>
                    <th className="num">Interest %</th>
                    <th className="num">Fees paid</th>
                    <th className="num">Monthly</th>
                    <th>Net worth</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {activePersonalLoans.map(({ loan: l }) => (
                    <tr key={l.id ?? l.name}>
                      <td>{l.name}</td>
                      <td>{l.dueDate ? fmtDate(l.dueDate) : "—"}</td>
                      <td className="num">{l.tenureMonths ? `${l.tenureMonths} mo` : "—"}</td>
                      <td className="num">{fmt2(l.principal)}</td>
                      <td className="num">
                        <div>{fmt2(l.outstanding)}</div>
                        {l.principal > 0 &&
                          (() => {
                            const pct = Math.min(
                              100,
                              Math.max(0, ((l.principal - l.outstanding) / l.principal) * 100)
                            );
                            return (
                              <div
                                className="progress sm"
                                style={{ marginTop: 4, minWidth: 72 }}
                                title={`${pct.toFixed(1)}% repaid`}
                                role="progressbar"
                                aria-label="Repaid"
                                aria-valuemin={0}
                                aria-valuemax={100}
                                aria-valuenow={Math.round(pct)}
                              >
                                <i style={{ width: `${pct}%` }} />
                              </div>
                            );
                          })()}
                      </td>
                      <td className="num">{l.interestRateApr.toFixed(2)}</td>
                      <td className="num">{fmt2(l.feesPaid)}</td>
                      <td className="num">{l.monthly > 0 ? fmt2(l.monthly) : "—"}</td>
                      <td>
                        {l.excludeFromNetWorth ? "Excluded" : "Included"}
                      </td>
                      <td style={{ display: "flex", gap: 6 }}>
                        {l.outstanding > 0 && l.id ? (
                          <button type="button" className="btn sm" onClick={() => setPayLoan(l)}>
                            Pay
                          </button>
                        ) : null}
                        {l.id ? (
                          <button type="button" className="btn ghost sm" onClick={() => setAddLoanModal(l)}>
                            Add
                          </button>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          ) : null}

          {archivedBalanceTransfers.length > 0 && (
            <details className="debt-archive">
              <summary>
                Archive — {archivedBalanceTransfers.length} paid balance transfer{archivedBalanceTransfers.length === 1 ? "" : "s"}
              </summary>
              <div className="card table-scroll" style={{ marginTop: 0, borderTop: "none" }}>
                <table className="other-loans-table other-loans-table-bt">
                  <thead>
                    <tr>
                      <th>Loan</th>
                      <th>Source card</th>
                      <th className="num">Principal</th>
                      <th className="num">Amount paid</th>
                      <th className="num">BT charge</th>
                      <th className="num">Tenure</th>
                      <th className="num">Interest %</th>
                      <th>Paid on</th>
                    </tr>
                  </thead>
                  <tbody>
                    {archivedBalanceTransfers.map(({ loan: l }) => (
                      <tr key={l.id ?? l.name}>
                        <td>{l.name}</td>
                        <td>{creditCardLabel(cardsWithIds, l.sourceCreditCardId)}</td>
                        <td className="num">{fmt2(l.principal)}</td>
                        <td className="num">{fmt2(l.amountPaid)}</td>
                        <td className="num">{fmt2(l.financeCharge ?? 0)}</td>
                        <td className="num">{l.tenureMonths ? `${l.tenureMonths} mo` : "—"}</td>
                        <td className="num">{l.interestRateApr.toFixed(2)}</td>
                        <td>{l.paidAt ? fmtDate(l.paidAt.slice(0, 10)) : "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          )}

          {archivedPersonalLoans.length > 0 && (
            <details className="debt-archive">
              <summary>
                Archive — {archivedPersonalLoans.length} paid personal loan{archivedPersonalLoans.length === 1 ? "" : "s"}
              </summary>
              <div className="card table-scroll" style={{ marginTop: 0, borderTop: "none" }}>
                <table className="other-loans-table other-loans-table-personal">
                  <thead>
                    <tr>
                      <th>Loan</th>
                      <th className="num">Tenure</th>
                      <th className="num">Principal</th>
                      <th className="num">Amount paid</th>
                      <th className="num">Interest %</th>
                      <th className="num">Fees paid</th>
                      <th className="num">Monthly</th>
                      <th>Paid on</th>
                    </tr>
                  </thead>
                  <tbody>
                    {archivedPersonalLoans.map(({ loan: l }) => (
                      <tr key={l.id ?? l.name}>
                        <td>{l.name}</td>
                        <td className="num">{l.tenureMonths ? `${l.tenureMonths} mo` : "—"}</td>
                        <td className="num">{fmt2(l.principal)}</td>
                        <td className="num">{fmt2(l.amountPaid)}</td>
                        <td className="num">{l.interestRateApr.toFixed(2)}</td>
                        <td className="num">{fmt2(l.feesPaid)}</td>
                        <td className="num">{l.monthly > 0 ? fmt2(l.monthly) : "—"}</td>
                        <td>{l.paidAt ? fmtDate(l.paidAt.slice(0, 10)) : "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          )}
        </>
      )}

      {payLoan ? (
        <OtherLoanPayModal
          loan={payLoan}
          onClose={() => setPayLoan(null)}
          onPaid={reloadAfterPay}
          onLoanChanged={refreshLoansOnly}
        />
      ) : null}

      {addLoanModal ? (
        <OtherLoanAddModal
          loan={addLoanModal}
          onLoanChanged={refreshLoansOnly}
          onClose={() => setAddLoanModal(null)}
          onAdded={reloadAfterAdd}
        />
      ) : null}
    </>
  );
}
