"use client";

import { useState, type ReactNode } from "react";
import { RangeField } from "@/components/fire/shared";
import { SRS_RULES } from "@/lib/fire/assumptions";
import { fmt, fmt2 } from "@/lib/finance/helpers";
import { RELIEF_CAP, type TaxEstimateInput } from "@/lib/tax/estimate";
import {
  clampPlan,
  CPF_TOP_UP_FAMILY_CAP,
  CPF_TOP_UP_SELF_CAP,
  daysToDeadline,
  DONATION_SLIDER_MAX,
  EMPTY_SAVER_PLAN,
  runSaver,
  SAVER_OPTIONS,
  saverLines,
  saverRoom,
  saverVerdict,
  topBand,
  type SaverOption,
  type SaverPlan,
} from "@/lib/tax/saver";
import type { TaxDeductionLine } from "@/lib/tax/types";
import { sgtTodayYmd } from "@/lib/time/sgt";

type Props = {
  /** The estimate this builds on, including the deductions already entered. */
  input: TaxEstimateInput;
  /** CPF balances, which limit how much of a top-up to yourself gets relief. */
  sa: number;
  ma: number;
  /** Adds the planned amounts to the estimate's deductions. */
  onApply: (lines: TaxDeductionLine[]) => void;
};

const pct = (n: number) => `${Number((n * 100).toFixed(1))}%`;

const OPTION: Record<SaverOption, { label: string; lock: ReactNode; full: string }> = {
  cpfSelf: {
    label: "CPF top-up (yourself)",
    lock: "Can't be undone. SA money stays in until at least 55, mostly for monthly payouts from 65.",
    full: `No relief left: the ${fmt(CPF_TOP_UP_SELF_CAP)} yearly limit is used, or your SA and MediSave are full.`,
  },
  cpfFamily: {
    label: "CPF top-up (family)",
    lock: "Goes to a parent, grandparent, spouse or sibling for good. Conditions apply, and top-ups the government matches get no relief.",
    full: `No relief left: the ${fmt(CPF_TOP_UP_FAMILY_CAP)} yearly limit is used.`,
  },
  srs: {
    label: "SRS",
    lock: `Withdraw before retirement age (${SRS_RULES.statutoryRetirementAgeFromJul2026} if you start now) and you pay a ${pct(SRS_RULES.earlyWithdrawalPenalty)} penalty plus tax on all of it; from then, only half is taxed. Earns almost nothing unless invested.`,
    full: `No relief left: the ${fmt(SRS_RULES.annualCapCitizenPr)} yearly limit is used.`,
  },
  donation: {
    label: "Donations",
    lock: "The money is gone, so this always costs more than it saves. Only approved IPCs count, at 2.5× the amount.",
    full: "",
  },
};

export function TaxSaver({ input, sa, ma, onApply }: Props) {
  const [wanted, setWanted] = useState<SaverPlan>(EMPTY_SAVER_PLAN);
  const incomeYear = input.yearOfAssessment - 1;
  const room = saverRoom(input.otherDeductions, incomeYear, { sa, ma });
  const plan = clampPlan(wanted, room);
  const r = runSaver(input, plan);
  const band = topBand(r.before.chargeable, input.yearOfAssessment);
  const days = daysToDeadline(sgtTodayYmd(), incomeYear);

  const verdict = (o: SaverOption): ReactNode => {
    if (plan[o] <= 0) return null;
    const saved = r.alone[o];
    if (saved <= 0) return <b>Saves no tax.</b>;
    const line = (
      <b>
        Saves {fmt2(saved)} on its own ({pct(saved / plan[o])}).
      </b>
    );
    if (o === "donation") return <>{line} Net cost {fmt2(plan[o] - saved)}.</>;
    if (saverVerdict(saved, plan[o]) === "low") return <>{line} Small for money locked up this long.</>;
    return line;
  };

  const intro =
    r.before.tax <= 0 ? (
      <>You&apos;re not expected to pay any tax for this year, so none of these would save you anything.</>
    ) : r.before.reliefsCapped || r.before.reliefs >= RELIEF_CAP ? (
      <>Your reliefs have reached the {fmt(RELIEF_CAP)} limit, so CPF and SRS won&apos;t save more tax.</>
    ) : (
      <>
        Your next {fmt2(band.room)} of deductions saves {pct(band.rate)}
        {band.nextRate > 0 ? <>; after that it drops to {pct(band.nextRate)}</> : <>; after that it saves nothing</>}.
        {band.rate <= SRS_RULES.earlyWithdrawalPenalty
          ? " That is a small saving. Keeping the cash for your emergency fund or home may well be the better choice this year."
          : ""}
      </>
    );

  return (
    <section className="card tax-saver" id="tax-saver" aria-labelledby="tax-saver-title">
      <div className="section-head" style={{ marginBottom: 4 }}>
        <h3 id="tax-saver-title" style={{ margin: 0 }}>
          Tax-saver
        </h3>
        <span className="tag">
          {days < 0 ? `Closed 31 Dec ${incomeYear}` : days === 0 ? "Last day" : `${days} day${days === 1 ? "" : "s"} left`}
        </span>
      </div>
      <p className="note">
        What you&apos;d save by putting money in by 31 Dec {incomeYear}. Banks and CPF may stop taking
        payments earlier, so don&apos;t leave it to the last day.
      </p>
      <p>{intro}</p>

      <div className="tax-saver-options">
        {SAVER_OPTIONS.map((o) => {
          const max = o === "donation" ? DONATION_SLIDER_MAX : room[o];
          return max <= 0 ? (
            <div key={o} className="fire-field">
              <div className="fire-field-top">
                <b>{OPTION[o].label}</b>
              </div>
              <div className="fire-field-hint">{OPTION[o].full}</div>
            </div>
          ) : (
            <RangeField
              key={o}
              id={`tax-saver-${o}`}
              label={OPTION[o].label}
              kind="money"
              value={plan[o]}
              min={0}
              max={max}
              step={100}
              onChange={(v) => setWanted((prev) => ({ ...prev, [o]: v }))}
              hint={
                <>
                  {verdict(o)}
                  <div>
                    {o === "donation" ? "" : `Up to ${fmt(max)}. `}
                    {OPTION[o].lock}
                  </div>
                </>
              }
            />
          );
        })}
      </div>

      <div className="grid g3 tax-saver-result" aria-live="polite">
        <div className="stat">
          <div className="lbl">You put in</div>
          <div className="val">{fmt2(r.cash)}</div>
        </div>
        <div className="stat accent">
          <div className="lbl">Tax saved</div>
          <div className="val">{fmt2(r.saved)}</div>
          {r.cash > 0 ? <div className="note">{pct(r.saved / r.cash)} of what you put in</div> : null}
        </div>
        <div className="stat">
          <div className="lbl">Tax for YA {input.yearOfAssessment}</div>
          <div className="val">{fmt2(r.after.tax)}</div>
          <div className="note">was {fmt2(r.before.tax)}</div>
        </div>
      </div>
      {r.after.reliefsCapped ? (
        <p className="note">
          This goes over the {fmt(RELIEF_CAP)} limit on total reliefs. The part above it saves nothing.
        </p>
      ) : null}

      <div className="toolbar" style={{ marginTop: 12 }}>
        <button
          type="button"
          className="btn sm"
          disabled={r.cash <= 0}
          onClick={() => {
            onApply(saverLines(plan));
            setWanted(EMPTY_SAVER_PLAN);
          }}
        >
          Add to deductions
        </button>
        <button type="button" className="btn ghost sm" disabled={r.cash <= 0} onClick={() => setWanted(EMPTY_SAVER_PLAN)}>
          Reset
        </button>
        <span className="note">
          Only a what-if until you add it. Limits are for citizens and PRs; this is an estimate, not
          financial advice.
        </span>
      </div>
    </section>
  );
}
