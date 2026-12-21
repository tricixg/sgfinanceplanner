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
    <div className="card table-scroll">
      <table>
        <thead>
          <tr>
            <th>Card</th>
            <th>Statement</th>
            <th>Due</th>
            <th className="num">Statement amt</th>
            <th className="num">Min due</th>
            <th
              className="num"
              title="Cashback credited on this statement. The bank total already has it taken off, so it doesn't change what you owe; it counts as Cashback income. Enter 0 if there was none."
            >
              Cashback
            </th>
            <th className="num">Outstanding</th>
            <th className="num">Tracked</th>
            <th className="num">Untracked</th>
            <th>Paid</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {cards.map((c) => {
            const cardKey = c.id ?? c.name;
            const stmt = statementByCardKey.get(cardKey);
            const rowSaving = stmt != null && savingRow === stmt.id;
            const rowUndoing = stmt != null && undoingRow === stmt.id;
            const paidStatus = !stmt ? null : stmt.paidAt ? "paid" : stmt.amountPaid > 0 ? "part" : "unpaid";

            return (
              <tr key={cardKey} className={stmt?.isOverdue ? "row-overdue" : undefined}>
                <td>
                  {c.name}
                  {stmt ? (
                    <div className="note">
                      {fmtCardDate(stmt.cycleStartDate)} – {fmtCardDate(stmt.cycleEndDate)}
                      {stmt.carriedForwardIn > 0
                        ? stmt.amountIncludesPriorBalance && stmt.actualAmount != null
                          ? ` · prev balance ${fmt2(stmt.carriedForwardIn)} (in total)`
                          : ` · carried ${fmt2(stmt.carriedForwardIn)}`
                        : ""}
                    </div>
                  ) : (
                    <div className="note">Syncing statement…</div>
                  )}
                </td>
                <td>{stmt ? fmtCardDate(stmt.statementCloseDate) : "—"}</td>
                <td>{stmt ? fmtCardDate(stmt.paymentDueDate) : `Day ${c.paymentDueDay}`}</td>
                <td className="num">
                  {stmt && !stmt.paidAt ? (
                    <>
                      <DecimalTextInput
                        style={{ width: 88 }}
                        disabled={rowSaving}
                        value={
                          draftActual[stmt.id] ??
                          (stmt.actualAmount != null ? String(stmt.actualAmount) : "")
                        }
                        placeholder="Add"
                        onChange={(v) =>
                          onDraftActualChange((prev) => ({ ...prev, [stmt.id]: v }))
                        }
                      />
                      <label
                        className="note"
                        style={{ display: "flex", gap: 4, alignItems: "center", whiteSpace: "nowrap" }}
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
                  ) : stmt ? (
                    fmt2(stmt.actualAmount ?? 0)
                  ) : (
                    "—"
                  )}
                  {stmt && stmt.balanceTransferPortion > 0 ? (
                    <div className="note">incl. BT {fmt2(stmt.balanceTransferPortion)} at 0%</div>
                  ) : null}
                </td>
                <td className="num">
                  {stmt && !stmt.paidAt ? (
                    <DecimalTextInput
                      style={{ width: 88 }}
                      disabled={rowSaving}
                      value={
                        draftMinDue[stmt.id] ??
                        (stmt.minimumDue != null ? String(stmt.minimumDue) : "")
                      }
                      placeholder="Add"
                      onChange={(v) =>
                        onDraftMinDueChange((prev) => ({ ...prev, [stmt.id]: v }))
                      }
                    />
                  ) : stmt?.minimumDue != null ? (
                    fmt2(stmt.minimumDue)
                  ) : (
                    "—"
                  )}
                </td>
                <td className="num">
                  {stmt ? (
                    <>
                      <DecimalTextInput
                        style={{ width: 88 }}
                        disabled={rowSaving}
                        value={cashbackDraftValue(stmt, draftCashback)}
                        placeholder={earnsCashback(c) ? "Add" : "—"}
                        aria-label={`Cashback credited on ${c.name} statement`}
                        onChange={(v) =>
                          onDraftCashbackChange((prev) => ({ ...prev, [stmt.id]: v }))
                        }
                      />
                      {stmt.cashbackAmount == null && earnsCashback(c) ? (
                        <div>
                          <span className="tag t-soon" title="Cashback not entered for this statement yet. Enter 0 if there was none.">
                            Enter cashback
                          </span>
                        </div>
                      ) : stmt.cashbackAmount === 0 ? (
                        <div className="note">none this month</div>
                      ) : null}
                    </>
                  ) : (
                    "—"
                  )}
                </td>
                <td className="num">{stmt ? fmt2(stmt.outstandingBalance) : "—"}</td>
                <td className="num">{stmt ? fmt2(stmt.trackedAmount) : "—"}</td>
                <td className="num">
                  {stmt?.untrackedAmount != null ? fmt2(stmt.untrackedAmount) : "—"}
                </td>
                <td>
                  {stmt && paidStatus ? (
                    <span
                      className={`cs-paid-chip ${paidStatus}`}
                      title={
                        paidStatus === "paid"
                          ? `Paid in full · ${fmt2(stmt.amountPaid)}`
                          : paidStatus === "part"
                            ? `Paid ${fmt2(stmt.amountPaid)} of ${fmt2(stmt.actualAmount ?? stmt.amountPaid)} · ${fmt2(stmt.outstandingBalance)} outstanding`
                            : `No payment yet · ${fmt2(stmt.outstandingBalance)} outstanding`
                      }
                    >
                      {paidStatus === "paid" ? "Paid" : paidStatus === "part" ? "Partial" : "Unpaid"}
                      {stmt.amountPaid > 0 ? ` ${fmt2(stmt.amountPaid)}` : ""}
                    </span>
                  ) : (
                    "—"
                  )}
                </td>
                <td>
                  {stmt ? (
                    <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                      {!stmt.paidAt || cashbackDraftChanged(stmt, draftCashback) ? (
                        <button
                          type="button"
                          className="btn ghost sm"
                          disabled={rowSaving || rowUndoing || savingConfig}
                          onClick={() => onSaveRow(stmt)}
                        >
                          {rowSaving ? "Saving…" : "Save"}
                        </button>
                      ) : null}
                      {!stmt.paidAt &&
                      (stmt.outstandingBalance > 0 ||
                        (stmt.actualAmount != null && stmt.actualAmount > 0)) ? (
                        <button
                          type="button"
                          className="btn sm"
                          disabled={rowSaving || rowUndoing || savingConfig}
                          onClick={() => onPay(stmt)}
                        >
                          Pay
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
                            disabled={
                              rowSaving ||
                              rowUndoing ||
                              savingConfig ||
                              !stmt.paymentSavingsTransactionId
                            }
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
                  ) : null}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
