"use client";

import { EmptyState } from "@/components/ui/States";
import type { CreditCard } from "@/lib/types";
import { rewardTagClass } from "@/components/credit-cards/card-ui";

type Props = {
  cards: CreditCard[];
  onAdd: () => void;
  addDisabled?: boolean;
};

export function CardListSection({ cards, onAdd, addDisabled }: Props) {
  return (
    <div className="card table-scroll">
      {cards.length === 0 ? (
        <EmptyState
          emoji="💳"
          title="No credit cards yet"
          action={
            <button type="button" className="btn sm" onClick={onAdd} disabled={addDisabled}>
              Add a card
            </button>
          }
        >
          Add your cards to track statements, due dates and rewards in one place.
        </EmptyState>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Card</th>
              <th>Bank</th>
              <th>Rewards</th>
              <th className="num">Interest %</th>
              <th className="num">Stmt day</th>
              <th className="num">Due day</th>
            </tr>
          </thead>
          <tbody>
            {cards.map((c, i) => (
              <tr key={i}>
                <td>{c.name}</td>
                <td>{c.bank ?? "—"}</td>
                <td>
                  {c.rewardHeadline ? (
                    <>
                      <span className={rewardTagClass(c.rewardType)}>
                        {c.rewardType ?? "—"}
                      </span>
                      <div className="note" style={{ marginTop: 4 }}>
                        {c.rewardHeadline}
                      </div>
                    </>
                  ) : (
                    <span style={{ color: "var(--muted)" }}>—</span>
                  )}
                </td>
                <td className="num">{(c.interestRateApr ?? 0).toFixed(2)}</td>
                <td className="num">Day {c.statementDay}</td>
                <td className="num">Day {c.paymentDueDay}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
