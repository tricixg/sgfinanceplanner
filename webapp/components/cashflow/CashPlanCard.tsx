"use client";

import { useState } from "react";
import { CashLines, CashTotal, signed, working } from "@/components/cashflow/CashPlanSheet";
import { LoadErrorCallout } from "@/components/app/LoadErrorCallout";
import { DecimalInput } from "@/components/DecimalInput";
import { InlineConfirm } from "@/components/InlineConfirm";
import { CardHeader } from "@/components/ui/CardHeader";
import { useAccounts } from "@/hooks/useAccounts";
import type { useCardStatements } from "@/hooks/useCardStatements";
import { useCashPlan } from "@/hooks/useCashPlan";
import { useOutstandingCardStatements } from "@/hooks/useOutstandingCardStatements";
import { estimatedDues, issuedDues, listPaydays, startingYm } from "@/lib/cash-plan/card-dues";
import {
  planTotals,
  startNextMonth,
  sumLines,
  withCardBills,
  type CashLine,
  type CashPlan,
  type LineGroup,
  type SheetKey,
} from "@/lib/cash-plan/plan";
import { stableTakeHome } from "@/lib/finance";
import { addMonthsYm } from "@/lib/finance/calendar";
import { fmt2 } from "@/lib/finance/helpers";
import { sgtTodayYmd } from "@/lib/time/sgt";
import type { DashboardState } from "@/lib/types";

const STATUS_TEXT = { idle: "", saving: "Saving…", saved: "Saved", error: "Not saved" } as const;

const monthName = (ym: string) =>
  new Date(Number(ym.slice(0, 4)), Number(ym.slice(5)) - 1, 1).toLocaleDateString("en-GB", {
    month: "long",
  });

const dayMonth = (ymd: string) =>
  new Date(`${ymd}T00:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short" });

type Props = {
  state: DashboardState;
  authEnabled: boolean;
  cardStatements: ReturnType<typeof useCardStatements>;
};

/** Cash in hand now → left after bills → carried into next month's pay → left after its bills. */
export function CashPlanCard({ state: S, authEnabled, cardStatements }: Props) {
  const {
    plan: saved,
    update: save,
    status,
  } = useCashPlan(
    authEnabled,
    startingYm(sgtTodayYmd(), S.salaryCreditDay),
    stableTakeHome(S)
  );
  const { accounts } = useAccounts();
  const outstanding = useOutstandingCardStatements();
  const [confirming, setConfirming] = useState(false);

  // Card bills follow Credit Cards. Until both card loads succeed, the last saved lines show.
  const cardsError = outstanding.loadError ?? cardStatements.loadError;
  const cardsReady =
    authEnabled && !cardsError && !outstanding.loading && !cardStatements.loading;
  const withCards = (p: CashPlan): CashPlan =>
    cardsReady
      ? withCardBills(
          p,
          {
            issued: issuedDues(outstanding.statements),
            estimated: estimatedDues(cardStatements.bundle.openCycles, S.creditCards),
          },
          ...listPaydays(p.ym, S.salaryCreditDay)
        )
      : p;
  const plan = withCards(saved);
  const update = (fn: (p: CashPlan) => CashPlan) => save((p) => fn(withCards(p)));

  const totals = planTotals(plan);
  const thisMonth = monthName(plan.ym);
  const nextMonth = monthName(addMonthsYm(plan.ym, 1));
  const [payday] = listPaydays(plan.ym, S.salaryCreditDay);

  const setStart = (key: SheetKey, start: number) =>
    update((p) => ({ ...p, [key]: { ...p[key], start } }));
  const setLines = (key: SheetKey, group: LineGroup) => (lines: CashLine[]) =>
    update((p) => {
      // Card lines are rebuilt from Credit Cards, so a removed one has to be remembered.
      const removed = p[key][group].flatMap((l) =>
        l.cardKey && !lines.some((x) => x.cardKey === l.cardKey) ? [l.cardKey] : []
      );
      return {
        ...p,
        hidden: [...p.hidden, ...removed],
        [key]: { ...p[key], [group]: lines },
      };
    });
  const lineCount = (p: CashPlan) => p.now.bills.length + p.next.bills.length;
  const hiddenCount = lineCount(withCards({ ...saved, hidden: [] })) - lineCount(plan);

  return (
    <div className="cash-plan">
      <div className="cash-plan-bar">
        <button type="button" className="btn ghost sm" onClick={() => setConfirming(true)}>
          Start {nextMonth}
        </button>
        {hiddenCount > 0 ? (
          <button
            type="button"
            className="btn ghost sm"
            onClick={() => save((p) => ({ ...p, hidden: [] }))}
          >
            Bring back {hiddenCount} card bill{hiddenCount === 1 ? "" : "s"}
          </button>
        ) : null}
        <span className="note" role="status">
          {STATUS_TEXT[status]}
        </span>
      </div>
      {cardsError ? (
        <LoadErrorCallout
          title="Card bills may be out of date."
          message={cardsError}
          onRetry={() => {
            void outstanding.reload();
            void cardStatements.reload();
          }}
        >
          {cardsError}
        </LoadErrorCallout>
      ) : null}
      {confirming ? (
        <InlineConfirm
          danger={false}
          prompt={`Been paid? ${nextMonth} becomes your current list with your pay added to what's left, and ${thisMonth}'s list is cleared.`}
          confirmLabel={`Start ${nextMonth}`}
          onConfirm={() => {
            update(startNextMonth);
            setConfirming(false);
          }}
          onCancel={() => setConfirming(false)}
        />
      ) : null}

      <div className="cash-plan-grid">
        <div className="card">
          <CardHeader
            title={thisMonth}
            subtitle="Untick a line once it's already in your cash figure."
          />
          <div className="cash-plan-start">
            <label htmlFor="cash-plan-now">Cash now</label>
            {accounts.length > 0 ? (
              <select
                value=""
                aria-label="Use an account balance as cash now"
                onChange={(e) => {
                  const a = accounts.find((x) => x.id === e.target.value);
                  if (a) setStart("now", Math.max(0, a.balance));
                }}
              >
                <option value="">Use balance of…</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} ({fmt2(a.balance)})
                  </option>
                ))}
              </select>
            ) : null}
            <DecimalInput
              id="cash-plan-now"
              value={plan.now.start}
              min={0}
              step={0.01}
              onChange={(n) => setStart("now", n)}
            />
          </div>
          <CashLines
            title="Coming in or set aside"
            lines={plan.now.lines}
            onChange={setLines("now", "lines")}
            twoWay
            defaultOut={false}
            placeholder="+50 dinner claim"
          />
          <CashTotal
            label="Cash available"
            value={totals.now.available}
            note={working(plan.now.start, sumLines(plan.now.lines))}
          />
          <CashLines
            title="Bills due before payday"
            lines={plan.now.bills}
            onChange={setLines("now", "bills")}
            defaultOut
            placeholder="250 card bill"
          />
          <CashTotal
            strong
            label="Left after bills"
            value={totals.now.left}
            note={working(totals.now.available, sumLines(plan.now.bills))}
          />
        </div>

        <div className="card">
          <CardHeader title={nextMonth} subtitle={`Payday ${dayMonth(payday)}`} />
          <div className="cash-plan-start">
            <label htmlFor="cash-plan-next">Pay</label>
            <DecimalInput
              id="cash-plan-next"
              value={plan.next.start}
              min={0}
              step={0.01}
              onChange={(n) => setStart("next", n)}
            />
          </div>
          <CashTotal
            label={`${totals.now.left < 0 ? "Short" : "Left over"} from ${thisMonth}`}
            value={totals.now.left}
          />
          <CashLines
            title="Monthly commitments"
            lines={plan.next.lines}
            onChange={setLines("next", "lines")}
            twoWay
            defaultOut
            placeholder="300 savings"
          />
          <CashTotal
            label="After commitments"
            value={totals.next.available}
            note={working(plan.next.start, totals.now.left, sumLines(plan.next.lines))}
          />
          <CashLines
            title="Bills due after payday"
            lines={plan.next.bills}
            onChange={setLines("next", "bills")}
            defaultOut
            placeholder="120 insurance"
          />
          <CashTotal
            strong
            label="Left over"
            value={totals.next.left}
            note={
              <>
                {working(totals.next.available, sumLines(plan.next.bills))}
                {totals.next.left < 0 ? <span>Short by {signed(-totals.next.left)}</span> : null}
              </>
            }
          />
        </div>
      </div>
    </div>
  );
}
