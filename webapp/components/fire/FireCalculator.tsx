"use client";

import { CardHeader } from "@/components/ui/CardHeader";
import { ProgressBar } from "@/components/ui/ProgressBar";
import type { BudgetTier } from "@/lib/fire/plan";
import { PlanControls, type FireCtx } from "./FirePage";
import { Explainer, RangeField, ageLabel, money, moneyFull, pct, pctFlex } from "./shared";

type FireType = {
  key: "lean" | "regular" | "fat" | "coast" | "barista";
  name: string;
  tier?: BudgetTier;
  blurb: string;
};

const TYPES: FireType[] = [
  { key: "lean", name: "Lean FIRE", tier: "basic", blurb: "Basic budget: essentials in full, discretionary spending trimmed." },
  { key: "regular", name: "Regular FIRE", tier: "comfortable", blurb: "Comfortable budget: roughly today’s lifestyle, minus work costs." },
  { key: "fat", name: "Fat FIRE", tier: "premium", blurb: "Premium budget: more travel, dining and room for surprises." },
  { key: "coast", name: "Coast FIRE", blurb: "Invested enough that growth alone reaches Regular FIRE by your retirement age." },
  { key: "barista", name: "Barista FIRE", blurb: "Part-time income covers part of the comfortable budget; the portfolio covers the rest." },
];

export function FireCalculator({ ctx }: { ctx: FireCtx }) {
  const { result: r, plan, update, snapshot } = ctx;
  const accessible = Math.max(0, snapshot.accessible.total);
  const ageFor = (key: string) => r.milestones.find((m) => m.key === key)?.age ?? null;

  return (
    <div className="fire-two">
      <PlanControls ctx={ctx} />

      <div className="fire-stack">
        <div className="card">
          <CardHeader
            title="Five ways to FIRE"
            subtitle={`Your accessible assets today: ${money(accessible)}. Targets are in today’s dollars.`}
          />
          <div className="fire-types">
            {TYPES.map((t) => {
              const target = r.numbers[t.key];
              const isTarget = t.tier != null && t.tier === plan.targetTier;
              const progress = target && target > 0 ? accessible / target : 0;
              const age = t.key === "barista" ? null : ageFor(t.key);
              return (
                <div key={t.key} className={`fire-type ${isTarget ? "on" : ""}`}>
                  <div className="fire-type-head">
                    <h4>{t.name}</h4>
                    {t.tier ? (
                      <button
                        type="button"
                        className={`fire-chip ${isTarget ? "on" : ""}`}
                        aria-pressed={isTarget}
                        onClick={() => update({ targetTier: t.tier! })}
                      >
                        {isTarget ? "Your target" : "Make target"}
                      </button>
                    ) : null}
                  </div>
                  <div className="fire-type-num">{money(target)}</div>
                  <ProgressBar value={progress} size="sm" label={`${t.name} progress`} />
                  <div className="fire-type-foot">
                    <span>{target ? `${pct(Math.min(progress, 9.99))} there` : "Needs a budget"}</span>
                    <span>
                      {t.key === "barista"
                        ? `With ${money(plan.baristaMonthlyIncome)}/mo earned`
                        : progress >= 1
                          ? "Reached"
                          : age != null
                            ? `Age ${ageLabel(Math.ceil(age))}`
                            : t.key === "coast"
                              ? `Not before ${plan.retirementAge}`
                              : "Not before 80"}
                    </span>
                  </div>
                  <p className="card-sub">{t.blurb}</p>
                </div>
              );
            })}
          </div>
          <div className="fire-inline-fields">
            <RangeField
              label="Barista: part-time income a month"
              kind="money"
              value={plan.baristaMonthlyIncome}
              min={0}
              max={8_000}
              step={100}
              onChange={(v) => update({ baristaMonthlyIncome: v })}
              hint="Take-home pay you’d expect from part-time or freelance work in retirement."
            />
          </div>
          <Explainer>
            <p>
              <b>FIRE number</b> = annual retirement expenses ÷ withdrawal rate. Expenses are your target
              budget in today’s dollars at your retirement age — healthcare is allowed to rise faster
              than general inflation until then.
            </p>
            <p>
              <b>Coast FIRE</b> = Regular FIRE number ÷ (1 + real return)<sup>years to retirement</sup>,
              where the real return is after fees and inflation ({pctFlex(r.realNetReturn)} a year).
            </p>
            <p>
              <b>Barista FIRE</b> = (comfortable expenses − part-time income) ÷ withdrawal rate.
            </p>
            <p>
              These classic numbers ignore CPF LIFE and SRS. The estimated FIRE age on the Overview also
              counts them — see the Retirement bridge.
            </p>
          </Explainer>
        </div>

        <div className="card">
          <CardHeader
            title="Withdrawal rate comparison"
            subtitle={`FIRE number for ${moneyFull(r.annualExpensesAtRetirement)} a year of spending`}
          />
          <div className="fire-table-wrap">
            <table className="fire-table">
              <thead>
                <tr>
                  <th scope="col">Withdrawal rate</th>
                  <th scope="col">FIRE number</th>
                  <th scope="col">Vs. today</th>
                  <th scope="col" className="fire-rate-col">Typical use</th>
                </tr>
              </thead>
              <tbody>
                {r.withdrawalTable.map((row) => {
                  const active = Math.abs(row.rate - plan.withdrawalRate) < 1e-9;
                  const gap = row.fireNumber == null ? null : row.fireNumber - accessible;
                  return (
                    <tr key={`${row.rate}-${row.custom}`} className={active ? "on" : ""}>
                      <th scope="row">
                        <button
                          type="button"
                          className="fire-link"
                          onClick={() => update({ withdrawalRate: row.rate })}
                          aria-pressed={active}
                          title="Use this rate"
                        >
                          {pctFlex(row.rate)}
                        </button>
                        {row.custom ? <span className="fire-tag">Custom</span> : null}
                        {active ? <span className="fire-tag fire-tag--on">In use</span> : null}
                        <span className="fire-rate-note">{rateNote(row.rate)}</span>
                      </th>
                      <td className="num">{moneyFull(row.fireNumber)}</td>
                      <td className={`num fire-gap ${gap != null && gap <= 0 ? "pos" : ""}`}>
                        {gap == null ? "—" : gap <= 0 ? "Covered" : `${money(gap)} to go`}
                      </td>
                      <td className="muted fire-rate-col">{rateNote(row.rate)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="fire-inline-fields">
            <RangeField
              label="Custom withdrawal rate"
              kind="pct"
              value={plan.customWithdrawalRate}
              min={0.015}
              max={0.07}
              step={0.0025}
              onChange={(v) => update({ customWithdrawalRate: v })}
            />
          </div>
          <p className="card-sub">
            A lower rate needs a bigger portfolio but is more likely to last. The 4% rule came from
            30-year US retirements; retiring at {plan.retirementAge} and planning to {plan.planningAge}{" "}
            means {Math.max(0, plan.planningAge - plan.retirementAge)} years, so 3–3.5% is the safer anchor.
          </p>
        </div>
      </div>
    </div>
  );
}

function rateNote(rate: number): string {
  if (rate < 0.03) return "Very cautious";
  if (rate < 0.035) return "40+ year retirements";
  if (rate < 0.04) return "Early retirement, balanced";
  if (rate < 0.045) return "Classic 30-year rule";
  return "Optimistic for early retirees";
}
