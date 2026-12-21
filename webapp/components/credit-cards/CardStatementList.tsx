"use client";

import type { CreditCard } from "@/lib/types";
import type { CardStatementComputed } from "@/lib/cards/types";
import { fmt2 } from "@/lib/finance/helpers";
import { DecimalTextInput } from "@/components/DecimalInput";
import { InlineConfirm } from "@/components/InlineConfirm";
import { fmtCardDate } from "@/components/credit-cards/card-ui";

/**
 * Whether the statement amount is the bank's full balance (incl. previous balance
 * and balance transfers). New entries default to the bank total; amounts saved
 * before this option keep their stored meaning (new charges only).
 */
export function statementIncludesPriorDraft(
  stmt: CardStatementComputed,
  drafts: Record<string, boolean>
): boolean {
  return drafts[stmt.id] ?? (stmt.actualAmount == null ? true : stmt.amountIncludesPriorBalance);
}

/** Cards whose statements should carry cashback (shows the "Enter cashback" nudge). */
export function earnsCashback(card: CreditCard): boolean {
  return card.rewardType === "cashback" || card.rewardType === "hybrid";
}

/** The cashback field's draft text, else the saved amount ("" = not entered). */
export function cashbackDraftValue(
  stmt: CardStatementComputed,
  drafts: Record<string, string>
): string {
  return drafts[stmt.id] ?? (stmt.cashbackAmount != null ? String(stmt.cashbackAmount) : "");
}

/** Whether the cashback field differs from what is saved. */
export function cashbackDraftChanged(
  stmt: CardStatementComputed,
  drafts: Record<string, string>
): boolean {
  const raw = cashbackDraftValue(stmt, drafts).trim();
  if (raw === "") return stmt.cashbackAmount != null;
  const n = parseFloat(raw);
  return !Number.isFinite(n) || stmt.cashbackAmount == null || n !== stmt.cashbackAmount;
}

/** The statement amount as keyed in: the statement due (before cashback) from Dec 2026,
 * the amount to pay on older statements. */
export function keyedStatementAmount(stmt: CardStatementComputed): number | null {
  return stmt.amountBeforeCashback ? stmt.statementAmount : stmt.actualAmount;
}

type Props = {
  cards: CreditCard[];
  statementByCardKey: Map<string, CardStatementComputed>;
  draftActual: Record<string, string>;
  onDraftActualChange: React.Dispatch<React.SetStateAction<Record<string, string>>>;
  draftMinDue: Record<string, string>;
  onDraftMinDueChange: React.Dispatch<React.SetStateAction<Record<string, string>>>;
  draftIncludesPrior: Record<string, boolean>;
  onDraftIncludesPriorChange: React.Dispatch<React.SetStateAction<Record<string, boolean>>>;
  draftCashback: Record<string, string>;
  onDraftCashbackChange: React.Dispatch<React.SetStateAction<Record<string, string>>>;
  savingRow: string | null;
  undoingRow: string | null;
  savingConfig: boolean;
  onSaveRow: (stmt: CardStatementComputed) => void;
  onUndoPayment: (stmt: CardStatementComputed) => void;
  onPay: (stmt: CardStatementComputed) => void;
  confirmUndoStatementId: string | null;
  onRequestUndoPayment: (stmt: CardStatementComputed) => void;
  onCancelUndoPayment: () => void;
};

export function CardStatementList({
  cards,
  statementByCardKey,
  draftActual,
  onDraftActualChange,
  draftMinDue,
  onDraftMinDueChange,
  draftIncludesPrior,
  onDraftIncludesPriorChange,
  draftCashback,
  onDraftCashbackChange,
  savingRow,
  undoingRow,
  savingConfig,
  onSaveRow,
  onUndoPayment,
  onPay,
  confirmUndoStatementId,
  onRequestUndoPayment,
  onCancelUndoPayment,
}: Props) {
  if (cards.length === 0) {
    return (
      <p className="note" style={{ fontStyle: "italic" }}>
        Add a card above to track statements.
      </p>
    );
  }

  return (
    <div className="card stmt-list" role="list" aria-label="Card statements">
      {cards.map((c) => {
        const cardKey = c.id ?? c.name;
        const stmt = statementByCardKey.get(cardKey);
        return (
          <StatementRow
            key={cardKey}
            card={c}
            stmt={stmt}
            draftActual={draftActual}
            onDraftActualChange={onDraftActualChange}
            draftMinDue={draftMinDue}
            onDraftMinDueChange={onDraftMinDueChange}
            draftIncludesPrior={draftIncludesPrior}
            onDraftIncludesPriorChange={onDraftIncludesPriorChange}
            draftCashback={draftCashback}
            onDraftCashbackChange={onDraftCashbackChange}
            savingRow={savingRow}
            undoingRow={undoingRow}
            savingConfig={savingConfig}
            onSaveRow={onSaveRow}
            onUndoPayment={onUndoPayment}
            onPay={onPay}
            confirmUndoStatementId={confirmUndoStatementId}
            onRequestUndoPayment={onRequestUndoPayment}
            onCancelUndoPayment={onCancelUndoPayment}
          />
        );
      })}
    </div>
  );
}

type RowProps = Omit<Props, "cards" | "statementByCardKey"> & {
  card: CreditCard;
  stmt: CardStatementComputed | undefined;
};

function paidStatusOf(stmt: CardStatementComputed): "paid" | "part" | "unpaid" | "overdue" {
  if (stmt.paidAt) return "paid";
  if (stmt.isOverdue) return "overdue";
  return stmt.amountPaid > 0 ? "part" : "unpaid";
}

const STATUS_LABEL = { paid: "Paid", part: "Partly paid", unpaid: "Unpaid", overdue: "Overdue" };

/** One card's statement: who/when, the three amounts to enter, what's owed, actions, details. */
function StatementRow({
  card: c,
  stmt,
  draftActual,
  onDraftActualChange,
  draftMinDue,
  onDraftMinDueChange,
  draftIncludesPrior,
  onDraftIncludesPriorChange,
  draftCashback,
  onDraftCashbackChange,
  savingRow,
  undoingRow,
  savingConfig,
  onSaveRow,
  onUndoPayment,
  onPay,
  confirmUndoStatementId,
  onRequestUndoPayment,
  onCancelUndoPayment,
}: RowProps) {
  if (!stmt) {
    return (
      <div className="stmt-row" role="listitem">
        <div className="stmt-card">
          <div className="stmt-card-name">{c.name}</div>
          <div className="stmt-card-sub">Syncing statement… · due day {c.paymentDueDay}</div>
        </div>
      </div>
    );
  }

  const rowSaving = savingRow === stmt.id;
  const rowUndoing = undoingRow === stmt.id;
  const busy = rowSaving || rowUndoing || savingConfig;
  const locked = Boolean(stmt.paidAt);
  const status = paidStatusOf(stmt);
  const showCashback = earnsCashback(c) || stmt.cashbackAmount != null;
  const keyed = keyedStatementAmount(stmt);
  // From Dec 2026 the cashback is part of what's owed, so it locks with the amounts once paid.
  const cashbackLocked = locked && stmt.amountBeforeCashback;
  const cashbackMissing = stmt.cashbackAmount == null && earnsCashback(c);
  const canSave =
    !locked || (!stmt.amountBeforeCashback && cashbackDraftChanged(stmt, draftCashback));
  const canPay =
    !locked && (stmt.outstandingBalance > 0 || (stmt.actualAmount != null && stmt.actualAmount > 0));
  const fieldId = (name: string) => `stmt-${stmt.id}-${name}`;

  const details: React.ReactNode[] = [];
  if (stmt.amountBeforeCashback && stmt.actualAmount != null && (stmt.cashbackAmount ?? 0) > 0) {
    details.push(
      <span key="topay" className="stmt-detail-strong">
        To pay after cashback {fmt2(stmt.actualAmount)}
      </span>
    );
  } else if (!stmt.amountBeforeCashback && (stmt.cashbackAmount ?? 0) > 0) {
    details.push(
      <span
        key="legacy"
        title="Statements before December 2026 were entered as the amount to pay, with cashback already taken off"
      >
        Amount entered after cashback
      </span>
    );
  }
  details.push(<span key="tracked">Tracked spend {fmt2(stmt.trackedAmount)}</span>);
  if (stmt.untrackedAmount != null) {
    const off = Math.abs(stmt.untrackedAmount) >= 0.01;
    details.push(
      <span
        key="untracked"
        className={off ? "stmt-detail-warn" : undefined}
        title="Statement amount not explained by the spending you recorded (cashback is added back)"
      >
        Untracked {fmt2(stmt.untrackedAmount)}
      </span>
    );
  }
  if (stmt.carriedForwardIn > 0) {
    details.push(
      <span key="carry">
        {stmt.amountIncludesPriorBalance && stmt.actualAmount != null
          ? `Previous balance ${fmt2(stmt.carriedForwardIn)} included in total`
          : `Carried forward ${fmt2(stmt.carriedForwardIn)}`}
      </span>
    );
  }
  if (stmt.balanceTransferPortion > 0) {
    details.push(
      <span key="bt">Includes balance transfer {fmt2(stmt.balanceTransferPortion)} at 0%</span>
    );
  }
  if (stmt.cashbackAmount === 0) details.push(<span key="cb0">No cashback this month</span>);

  return (
    <div className={`stmt-row${stmt.isOverdue ? " is-overdue" : ""}`} role="listitem">
      <div className="stmt-card">
        <div className="stmt-card-name">{c.name}</div>
        <div className="stmt-card-sub">
          Statement {fmtCardDate(stmt.statementCloseDate)} · due {fmtCardDate(stmt.paymentDueDate)}
        </div>
        <div className="stmt-card-cycle">
          Spend {fmtCardDate(stmt.cycleStartDate)} – {fmtCardDate(stmt.cycleEndDate)}
        </div>
      </div>

      <div className="stmt-field stmt-field-amount">
        <label
          htmlFor={fieldId("amount")}
          title={
            stmt.amountBeforeCashback
              ? "The statement due from your bank, before cashback. The amount to pay is this minus the cashback."
              : "The amount to pay, with cashback already taken off (statements before December 2026)."
          }
        >
          Statement amount
        </label>
        {locked ? (
          <div className="stmt-value">{fmt2(keyed ?? 0)}</div>
        ) : (
          <>
            <DecimalTextInput
              id={fieldId("amount")}
              disabled={rowSaving}
              value={draftActual[stmt.id] ?? (keyed != null ? String(keyed) : "")}
              placeholder="Add"
              onChange={(v) => onDraftActualChange((prev) => ({ ...prev, [stmt.id]: v }))}
            />
            <label
              className="stmt-check"
              title="Tick if this is the bank's total statement balance, including any balance transfer and previous unpaid balance. Untick if it is new charges only."
            >
              <input
                type="checkbox"
                disabled={rowSaving}
                checked={statementIncludesPriorDraft(stmt, draftIncludesPrior)}
                onChange={(e) => {
                  const checked = e.target.checked;
                  onDraftIncludesPriorChange((prev) => ({ ...prev, [stmt.id]: checked }));
                }}
              />
              Bank total
            </label>
          </>
        )}
      </div>

      <div className="stmt-field stmt-field-min">
        <label htmlFor={fieldId("min")}>Min due</label>
        {locked ? (
          <div className="stmt-value">{stmt.minimumDue != null ? fmt2(stmt.minimumDue) : "—"}</div>
        ) : (
          <DecimalTextInput
            id={fieldId("min")}
            disabled={rowSaving}
            value={draftMinDue[stmt.id] ?? (stmt.minimumDue != null ? String(stmt.minimumDue) : "")}
            placeholder="Add"
            onChange={(v) => onDraftMinDueChange((prev) => ({ ...prev, [stmt.id]: v }))}
          />
        )}
      </div>

      <div className="stmt-field stmt-field-cashback">
        {showCashback ? (
          <>
            <label
              htmlFor={fieldId("cashback")}
              title="Cashback credited on this statement. The bank total already has it taken off, so it doesn't change what you owe; it counts as Cashback income. Enter 0 if there was none."
            >
              Cashback
            </label>
            {cashbackLocked ? (
              <div className="stmt-value" id={fieldId("cashback")}>
                {stmt.cashbackAmount != null ? fmt2(stmt.cashbackAmount) : "—"}
              </div>
            ) : (
              <DecimalTextInput
                id={fieldId("cashback")}
                className={cashbackMissing ? "stmt-input-missing" : undefined}
                disabled={rowSaving}
                value={cashbackDraftValue(stmt, draftCashback)}
                placeholder="Add"
                aria-label={`Cashback credited on ${c.name} statement`}
                onChange={(v) => onDraftCashbackChange((prev) => ({ ...prev, [stmt.id]: v }))}
              />
            )}
            {cashbackMissing && !cashbackLocked ? (
              <span
                className="stmt-flag"
                title="Cashback not entered for this statement yet. Enter 0 if there was none."
              >
                Enter cashback
              </span>
            ) : null}
          </>
        ) : null}
      </div>

      <div className="stmt-owed">
        <div className="stmt-owed-lbl">Outstanding</div>
        <div className="stmt-owed-val">{fmt2(stmt.outstandingBalance)}</div>
        <span
          className={`cs-paid-chip ${status === "overdue" ? "unpaid" : status}`}
          title={
            status === "paid"
              ? `Paid in full · ${fmt2(stmt.amountPaid)}`
              : stmt.amountPaid > 0
                ? `Paid ${fmt2(stmt.amountPaid)} of ${fmt2(stmt.actualAmount ?? stmt.amountPaid)}`
                : "No payment yet"
          }
        >
          {STATUS_LABEL[status]}
          {status === "part" || (status === "overdue" && stmt.amountPaid > 0)
            ? ` · ${fmt2(stmt.amountPaid)}`
            : ""}
        </span>
      </div>

      <div className="stmt-actions">
        {canPay ? (
          <button type="button" className="btn sm" disabled={busy} onClick={() => onPay(stmt)}>
            Pay
          </button>
        ) : null}
        {canSave ? (
          <button
            type="button"
            className="btn ghost sm"
            disabled={busy}
            onClick={() => onSaveRow(stmt)}
          >
            {rowSaving ? "Saving…" : "Save"}
          </button>
        ) : null}
        {stmt.amountPaid > 0 ? (
          confirmUndoStatementId === stmt.id ? (
            <InlineConfirm
              prompt={`Undo payment for ${stmt.cardName}?`}
              confirmLabel="Undo payment"
              busy={rowUndoing}
              onConfirm={() => onUndoPayment(stmt)}
              onCancel={onCancelUndoPayment}
            />
          ) : (
            <button
              type="button"
              className="btn ghost sm"
              disabled={busy || !stmt.paymentSavingsTransactionId}
              title={
                stmt.paymentSavingsTransactionId
                  ? "Undo latest statement payment"
                  : "Undo unavailable for unlinked/legacy payments"
              }
              onClick={() => onRequestUndoPayment(stmt)}
            >
              Undo payment
            </button>
          )
        ) : null}
      </div>

      <div className="stmt-details">
        {details.map((d, i) => (
          <span key={i} className="stmt-detail">
            {d}
          </span>
        ))}
      </div>
    </div>
  );
}
