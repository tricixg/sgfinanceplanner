"use client";

import { useState } from "react";
import { CashLines, CashTotal, signed } from "@/components/cashflow/CashPlanSheet";
import { DecimalInput } from "@/components/DecimalInput";
import { InlineConfirm } from "@/components/InlineConfirm";
import { CardHeader } from "@/components/ui/CardHeader";
import { useAccounts } from "@/hooks/useAccounts";
import type { useCardStatements } from "@/hooks/useCardStatements";
import { useCashPlan } from "@/hooks/useCashPlan";
import { useOutstandingCardStatements } from "@/hooks/useOutstandingCardStatements";
import { estimatedDues, issuedDues, nextPaydays } from "@/lib/cash-plan/card-dues";
import {
  planTotals,
  startNextMonth,
  withCardBills,
  type CashLine,
  type LineGroup,
  type SheetKey,
} from "@/lib/cash-plan/plan";
import { stableTakeHome } from "@/lib/finance";
import { addMonthsYm } from "@/lib/finance/calendar";
import { currentYm, fmt2 } from "@/lib/finance/helpers";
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
  const { plan, update, status } = useCashPlan(authEnabled, currentYm(), stableTakeHome(S));
  const { accounts } = useAccounts();
  const outstanding = useOutstandingCardStatements();
  const [confirming, setConfirming] = useState(false);

  const totals = planTotals(plan);
  const thisMonth = monthName(plan.ym);
  const nextMonth = monthName(addMonthsYm(plan.ym, 1));
  const [payday, followingPayday] = nextPaydays(sgtTodayYmd(), S.salaryCreditDay);

  const setStart = (key: SheetKey, start: number) =>
    update((p) => ({ ...p, [key]: { ...p[key], start } }));
  const setLines = (key: SheetKey, group: LineGroup) => (lines: CashLine[]) =>
    update((p) => ({ ...p, [key]: { ...p[key], [group]: lines } }));

  const cardsReady =
    authEnabled &&
    !outstanding.loading &&
    !outstanding.loadError &&
    !cardStatements.loading &&
    !cardStatements.loadError;
  const fillCards = () =>
    update((p) =>
      withCardBills(
        p,
        {
          issued: issuedDues(outstanding.statements),
          estimated: estimatedDues(cardStatements.bundle.openCycles, S.creditCards),
        },
        payday,
        followingPayday
      )
    );

  return (
    <div className="cash-plan">
      <div className="cash-plan-bar">
        {authEnabled ? (
          <button type="button" className="btn ghost sm" disabled={!cardsReady} onClick={fillCards}>
            Fill in card bills
          </button>
        ) : null}
        <button type="button" className="btn ghost sm" onClick={() => setConfirming(true)}>
          Start {nextMonth}
        </button>
        <span className="note" role="status">
          {STATUS_TEXT[status]}
        </span>
      </div>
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
          <CashTotal label="Cash available" value={totals.now.available} />
          <CashLines
            title="Bills due before payday"
            lines={plan.now.bills}
            onChange={setLines("now", "bills")}
            defaultOut
            placeholder="250 card bill"
          />
          <CashTotal label="Left after bills" value={totals.now.afterBills} />
          <CashLines
            title="Bills due after payday"
            lines={plan.now.late}
            onChange={setLines("now", "late")}
            defaultOut
            placeholder="80 phone bill"
          />
          <CashTotal
            strong
            label={totals.now.left < 0 ? `To pay from ${nextMonth}` : "Left over"}
            value={totals.now.left}
          />
        </div>

        <div className="card">
          <CardHeader title={nextMonth} subtitle={`Next payday ${dayMonth(payday)}`} />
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
          <CashTotal label="After commitments" value={totals.next.available} />
          <CashLines
            title="Estimated bills"
            lines={plan.next.bills}
            onChange={setLines("next", "bills")}
            defaultOut
            placeholder="120 insurance"
          />
          <CashTotal
            strong
            label="Left over"
            value={totals.next.left}
            note={totals.next.left < 0 ? `Short by ${signed(-totals.next.left)}` : undefined}
          />
        </div>
      </div>
    </div>
  );
}
