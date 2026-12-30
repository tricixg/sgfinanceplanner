"use client";

import { useId, useRef, useState } from "react";
import type { ReactNode } from "react";
import { DecimalTextInput, parseDecimalInput } from "@/components/DecimalInput";
import { Icon } from "@/components/ui/Icon";
import { ProgressBar } from "@/components/ui/ProgressBar";
import { SkeletonLines } from "@/components/ui/States";
import { useReimbursements } from "@/hooks/useReimbursements";
import { useSubmitKey } from "@/hooks/useSubmitKey";
import { fetchJson } from "@/lib/fetch-json";
import { fmt2 } from "@/lib/finance/helpers";
import { formatTransactionWhen } from "@/lib/savings/format-transaction-when";
import { reimbursementStatus, remainingReimbursable } from "@/lib/transactions/reimburse-totals";
import type {
  FinancialAccount,
  ReimbursementHistoryItem,
  TransactionRecordType,
} from "@/lib/transactions/types";

type Props = {
  recordType: TransactionRecordType;
  id: string;
  /** Transaction value, without sign: the most that can be reimbursed. */
  amount: number;
  /** Reimbursed so far, as the list page knows it. */
  initialReimbursed: number;
  accounts: FinancialAccount[];
  initialAccountId?: string;
  busy: boolean;
  onBusyChange: (busy: boolean) => void;
  /** Extra form fields (category, benefit, statement…) and what they add to the request. */
  children?: ReactNode;
  extraPayload?: Record<string, unknown>;
  /** Extra check before saving; returns the message to show. */
  validate?: (amount: number) => string | null;
  /** Saved. The popup stays open so the new balance and history show. */
  onRecorded: () => void;
};

function HistoryRow({ item }: { item: ReimbursementHistoryItem }) {
  const details = [
    item.category,
    item.benefitName,
    item.appliedToStatement ? "Card statement" : null,
  ].filter(Boolean);
  return (
    <li className="list-row">
      <span className="list-row-icon in">
        <Icon name="arrow-down-left" />
      </span>
      <div className="list-row-main">
        <div className="list-row-title">{item.accountName ?? "Reimbursement"}</div>
        <div className="list-row-sub">{formatTransactionWhen(item.occurredAt)}</div>
        {details.length ? <div className="list-row-sub">{details.join(" · ")}</div> : null}
        {item.note ? <div className="list-row-sub">{item.note}</div> : null}
      </div>
      <div className="list-row-end list-row-amount in">+{fmt2(item.amount)}</div>
    </li>
  );
}

/**
 * The reimbursement part of a transaction popup: how much is back so far, the
 * history, and the form for what is left (hidden once fully reimbursed).
 */
export function ReimbursementSection({
  recordType,
  id,
  amount,
  initialReimbursed,
  accounts,
  initialAccountId = "",
  busy,
  onBusyChange,
  children,
  extraPayload,
  validate,
  onRecorded,
}: Props) {
  const { items, total, loadError, reload, recorded } = useReimbursements(
    recordType,
    id,
    initialReimbursed
  );
  // null = untouched, so the field follows what is left.
  const [draft, setDraft] = useState<string | null>(null);
  const [accountId, setAccountId] = useState(initialAccountId);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const lock = useRef(false);
  const submitKey = useSubmitKey();
  const titleId = useId();
  const hintId = useId();

  const status = reimbursementStatus(amount, total);
  const remaining = remainingReimbursable(amount, total);
  const value = draft ?? remaining.toFixed(2);
  const entered = Math.round((parseDecimalInput(value) ?? 0) * 100) / 100;
  const tooMuch = entered > remaining;

  const submit = async () => {
    if (lock.current || busy) return;
    const problem = validate?.(entered);
    if (problem) {
      setSaved("");
      setError(problem);
      return;
    }
    lock.current = true;
    onBusyChange(true);
    setError("");
    setSaved("");
    try {
      const payload = {
        amount: entered,
        financialAccountId: accountId || undefined,
        ...extraPayload,
      };
      const { res, data } = await fetchJson<{ error?: string }>(
        `/api/transactions/${recordType}/${id}/reimburse`,
        {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          // Same key when this reimbursement is re-submitted (retry after a timeout).
          body: JSON.stringify({ ...payload, clientRequestId: submitKey.keyFor(payload) }),
        }
      );
      if (!res.ok) throw new Error(data.error ?? "Reimburse failed");
      submitKey.reset();
      console.info("[ReimbursementSection] reimburse ok", { recordType, id });
      setDraft(null);
      setSaved(`${fmt2(entered)} reimbursement recorded`);
      recorded(entered);
      onRecorded();
    } catch (e) {
      const message = e instanceof Error ? e.message : "Reimburse failed";
      console.warn("[ReimbursementSection] reimburse failed", { recordType, id, message });
      setError(message);
      // It may have been saved before a timeout, or from another tab: show what is really left.
      void reload();
    } finally {
      lock.current = false;
      onBusyChange(false);
    }
  };

  return (
    <section className="reimb" aria-labelledby={titleId}>
      <div className="reimb-head">
        <h4 id={titleId}>Reimbursement</h4>
        {status !== "none" ? (
          <span className={`status-pill ${status === "full" ? "good" : "watch"}`}>
            {status === "full" ? "Fully reimbursed" : "Partly reimbursed"}
          </span>
        ) : null}
      </div>

      {status !== "none" ? (
        <>
          <div className="reimb-progress">
            <div className="reimb-figures">
              <span>
                <strong>{fmt2(total)}</strong> of {fmt2(amount)} back
              </span>
              {status === "partial" ? <span>{fmt2(remaining)} left</span> : null}
            </div>
            <ProgressBar value={Math.min(1, total / amount)} size="sm" label="Reimbursed so far" />
          </div>
          <h5 className="reimb-subhead">History{items?.length ? ` (${items.length})` : ""}</h5>
          {items?.length ? (
            <ul className="list reimb-history">
              {items.map((item) => (
                <HistoryRow key={`${item.recordType}-${item.id}`} item={item} />
              ))}
            </ul>
          ) : loadError ? null : (
            <SkeletonLines lines={2} label="Loading reimbursement history" />
          )}
        </>
      ) : null}
      {loadError ? (
        <p className="reimb-msg bad" role="alert">
          {loadError}{" "}
          <button type="button" className="btn ghost sm" onClick={() => void reload()}>
            Try again
          </button>
        </p>
      ) : null}

      <div role="status">{saved ? <p className="reimb-msg good">{saved}</p> : null}</div>

      {status !== "full" ? (
        <fieldset className="reimb-form" disabled={busy}>
          <label>
            Reimburse amount
            <DecimalTextInput
              value={value}
              onChange={(s) => {
                setDraft(s);
                setError("");
                setSaved("");
              }}
              aria-invalid={tooMuch}
              aria-describedby={hintId}
            />
            <span id={hintId} className={`reimb-hint ${tooMuch ? "bad" : ""}`}>
              {tooMuch ? `Only ${fmt2(remaining)} is left to reimburse` : `Up to ${fmt2(remaining)}`}
            </span>
          </label>
          <label>
            Credit account
            <select value={accountId} onChange={(e) => setAccountId(e.target.value)}>
              <option value="">Default original account</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </label>
          {children}
        </fieldset>
      ) : null}
      {error ? (
        <p className="reimb-msg bad" role="alert">
          {error}
        </p>
      ) : null}
      {status !== "full" ? (
        <button
          type="button"
          className="btn reimb-submit"
          onClick={() => void submit()}
          disabled={busy || tooMuch || !(entered > 0)}
        >
          {busy ? "Working…" : entered > 0 && !tooMuch ? `Reimburse ${fmt2(entered)}` : "Reimburse"}
        </button>
      ) : null}
    </section>
  );
}
