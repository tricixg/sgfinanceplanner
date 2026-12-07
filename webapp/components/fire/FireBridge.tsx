"use client";

import { useMemo, useState } from "react";
import type { ChartData } from "chart.js";
import { ChartBox } from "@/components/ChartBox";
import { CardHeader } from "@/components/ui/CardHeader";
import { simulateFire } from "@/lib/fire/simulate";
import { PlanControls, type FireCtx } from "./FirePage";
import { Explainer, FIRE_COLORS, ageLabel, indexForAge, markerPlugin, money, moneyChartOptions, moneyFull } from "./shared";

export function FireBridge({ ctx }: { ctx: FireCtx }) {
  const { plan, result: r } = ctx;
  const [shock, setShock] = useState(false);
  const b = r.bridge;

  const shocked = useMemo(
    () => (shock ? simulateFire({ ...r.simInput, shockAtRetirement: 0.25 }) : null),
    [shock, r.simInput]
  );
  const sim = shocked ?? r.sim;
  const real = (v: number, age: number) => v / Math.pow(1 + plan.inflation, Math.max(0, age - r.ageNow));

  const retireYears = useMemo(() => sim.years.filter((y) => y.phase === "retire"), [sim.years]);

  const funding = useMemo(() => {
    const ages = retireYears.map((y) => y.age);
    const toReal = (v: number, age: number) => v / Math.pow(1 + plan.inflation, Math.max(0, age - r.ageNow));
    const data: ChartData<"bar"> = {
      labels: ages.map((a) => String(Math.round(a))),
      datasets: [
        { label: "Your portfolio", data: retireYears.map((y) => toReal(y.fromPortfolio, y.age)), backgroundColor: FIRE_COLORS.moss, borderColor: "#fff", borderWidth: { top: 2, right: 0, bottom: 0, left: 0 }, borderRadius: 2 },
        { label: "CPF LIFE", data: retireYears.map((y) => toReal(y.fromCpfLife, y.age)), backgroundColor: FIRE_COLORS.gold, borderColor: "#fff", borderWidth: { top: 2, right: 0, bottom: 0, left: 0 }, borderRadius: 2 },
        { label: "SRS (after tax)", data: retireYears.map((y) => toReal(y.fromSrs, y.age)), backgroundColor: FIRE_COLORS.sky, borderColor: "#fff", borderWidth: { top: 2, right: 0, bottom: 0, left: 0 }, borderRadius: 2 },
        { label: "Unfunded", data: retireYears.map((y) => toReal(y.unfunded, y.age)), backgroundColor: FIRE_COLORS.rust, borderRadius: 3 },
      ],
    };
    const markers = [
      { index: indexForAge(ages, 55), label: "CPF 55", color: FIRE_COLORS.ink },
      { index: indexForAge(ages, plan.cpf.lifeStartAge), label: `CPF LIFE ${plan.cpf.lifeStartAge}`, color: FIRE_COLORS.gold },
    ];
    return { data, markers };
  }, [retireYears, plan.inflation, plan.cpf.lifeStartAge, r.ageNow]);

  const balance = useMemo(() => {
    const years = r.sim.years.filter((y) => y.age >= plan.retirementAge - 1);
    const ages = years.map((y) => y.age);
    const datasets: ChartData<"line">["datasets"] = [
      {
        label: "Portfolio (today’s $)",
        data: years.map((y) => y.portfolioReal),
        borderColor: FIRE_COLORS.moss,
        backgroundColor: FIRE_COLORS.mossFill,
        fill: true,
        borderWidth: 2,
        pointRadius: 0,
        tension: 0.25,
      },
    ];
    if (shocked) {
      const byAge = new Map(shocked.years.map((y) => [Math.round(y.age * 12), y.portfolioReal]));
      datasets.push({
        label: "After a 25% fall at retirement",
        data: years.map((y) => byAge.get(Math.round(y.age * 12)) ?? null),
        borderColor: FIRE_COLORS.gold,
        borderDash: [6, 4],
        borderWidth: 2,
        pointRadius: 0,
        tension: 0.25,
      });
    }
    const markers = [
      { index: indexForAge(ages, plan.retirementAge), label: `Retire ${plan.retirementAge}`, color: FIRE_COLORS.moss },
      { index: indexForAge(ages, plan.cpf.lifeStartAge), label: `CPF LIFE ${plan.cpf.lifeStartAge}`, color: FIRE_COLORS.gold },
    ];
    return { data: { labels: ages.map((a) => String(Math.round(a))), datasets } as ChartData<"line">, markers };
  }, [r.sim.years, shocked, plan.retirementAge, plan.cpf.lifeStartAge]);

  const surplus = b.surplusReal;
  const firstRetire = retireYears[0];
  const spendFirstYearReal = firstRetire ? real(firstRetire.expenses, firstRetire.age) : r.annualExpensesAtRetirement;
  const atLife = shocked ? shocked.portfolioAtCpfLifeReal : b.portfolioAtCpfLifeReal;
  const depleted = shocked ? shocked.depletedAtAge : b.depletedAtAge;

  return (
    <>
      <div className="card hero fire-hero">
        <div>
          <div className="hero-label">The bridge</div>
          <div className="hero-value">{b.bridgeYears} {b.bridgeYears === 1 ? "year" : "years"}</div>
          <div className="hero-meta">
            <span>
              From retiring at {ageLabel(b.retirementAge)} to CPF LIFE at {b.lifeStartAge}, your own
              investments pay for everything (with help from CPF’s 55 withdrawal and SRS).
            </span>
          </div>
          <div className={`fire-verdict ${surplus >= 0 ? "ok" : "short"}`} role="status">
            <b>{surplus >= 0 ? "On track" : "Short"}</b>
            <span>
              {surplus >= 0
                ? `${money(surplus)} more than you need at ${plan.retirementAge}, in today’s dollars.`
                : `${money(-surplus)} short at ${plan.retirementAge}, in today’s dollars.`}
            </span>
          </div>
        </div>
        <div className="hero-metrics fire-metrics-2">
          <div className="metric">
            <div className="metric-label">Needed to reach CPF LIFE</div>
            <div className="metric-value">{money(b.bridgeCapitalReal)}</div>
            <div className="metric-foot">Portfolio at {plan.retirementAge}, today’s $</div>
          </div>
          <div className="metric">
            <div className="metric-label">Needed to last to {plan.planningAge}</div>
            <div className="metric-value">{money(b.totalCapitalReal)}</div>
            <div className="metric-foot">Counting CPF LIFE and SRS</div>
          </div>
          <div className="metric">
            <div className="metric-label">Projected at {plan.retirementAge}</div>
            <div className="metric-value">{money(b.projectedReal)}</div>
            <div className="metric-foot">Accessible portfolio, today’s $</div>
          </div>
        </div>
      </div>

      <div className="grid g3 fire-tiles">
        <div className="stat fire-tile">
          <div className="fire-tile-top"><span className="lbl">First-year spending</span></div>
          <div className="val">{money(spendFirstYearReal)}</div>
          <div className="note">Today’s $ · {money(firstRetire?.expenses ?? 0)} in future dollars</div>
        </div>
        <div className="stat fire-tile">
          <div className="fire-tile-top"><span className="lbl">Left when CPF LIFE starts</span></div>
          <div className={`val ${atLife != null && atLife <= 0 ? "neg" : ""}`}>{atLife == null ? "—" : money(atLife)}</div>
          <div className="note">Portfolio at {plan.cpf.lifeStartAge}, today’s $</div>
        </div>
        <div className="stat fire-tile">
          <div className="fire-tile-top"><span className="lbl">Money lasts</span></div>
          <div className={`val ${depleted != null ? "neg" : "pos"}`}>
            {depleted == null ? `Past ${plan.planningAge}` : `To ${ageLabel(depleted)}`}
          </div>
          <div className="note">CPF LIFE estimated {moneyFull(r.cpfLifeMonthly)}/mo from {plan.cpf.lifeStartAge}</div>
        </div>
      </div>

      <div className="fire-two">
        <PlanControls ctx={ctx} title="Bridge inputs" />
        <div className="fire-stack">
          <div className="card">
            <CardHeader
              title="Who pays each year"
              subtitle="Spending in retirement by source, today’s dollars"
              action={
                <label className="fire-check">
                  <input type="checkbox" checked={shock} onChange={(e) => setShock(e.target.checked)} />
                  <span>Test a 25% market fall at retirement</span>
                </label>
              }
            />
            {retireYears.length === 0 ? (
              <p className="card-sub">Set a retirement age before your planning age to see the bridge.</p>
            ) : (
              <ChartBox
                type="bar"
                data={funding.data as ChartData}
                options={moneyChartOptions({ stacked: true, tooltipTitle: (l) => `Age ${l}` })}
                plugins={[markerPlugin(funding.markers)]}
                ariaLabel="Stacked bar chart of retirement spending paid by the portfolio, CPF LIFE, SRS and any unfunded amount, by age"
              />
            )}
            <p className="card-sub">
              Once CPF LIFE starts it covers part of every year’s spending, so the portfolio only needs
              to fund the rest. Red bars are spending the plan can’t pay for.
            </p>
          </div>

          <div className="card">
            <CardHeader title="Portfolio through retirement" subtitle="Accessible portfolio, today’s dollars" />
            <ChartBox
              type="line"
              data={balance.data as ChartData}
              options={moneyChartOptions({ tooltipTitle: (l) => `Age ${l}` })}
              plugins={[markerPlugin(balance.markers)]}
              ariaLabel="Line chart of the accessible portfolio through retirement"
            />
          </div>

          <div className="card">
            <CardHeader title="The phases" subtitle="What pays for retirement, and when" />
            <ol className="fire-phases">
              <li>
                <b>{ageLabel(b.retirementAge)} → 55 · Portfolio only</b>
                <span>CPF is locked. Spending comes from your investments and cash above the emergency reserve.</span>
              </li>
              <li>
                <b>55 · CPF Retirement Account formed</b>
                <span>
                  {r.cpf.withdrawalAt55 > 0 && plan.cpf.withdrawAt55
                    ? `About ${money(r.cpf.withdrawalAt55)} can be withdrawn and is added to the portfolio.`
                    : plan.cpf.withdrawAt55
                      ? "Nothing projected to withdraw."
                      : "Withdrawal switched off — CPF stays in CPF."}{" "}
                  The rest is set aside for CPF LIFE.
                </span>
              </li>
              <li>
                <b>{plan.srs.accessAge} · SRS withdrawals</b>
                <span>Spread over 10 years, half taxable. Before then withdrawals cost a 5% penalty and are fully taxed.</span>
              </li>
              <li>
                <b>{plan.cpf.lifeStartAge}+ · CPF LIFE</b>
                <span>About {moneyFull(r.cpfLifeMonthly)} a month for life (future dollars, level Standard Plan).</span>
              </li>
            </ol>
            <Explainer>
              <p>
                <b>Required capital</b> is the smallest portfolio at your retirement age that pays every
                year’s spending to the target age, counting CPF LIFE, SRS and the 55 withdrawal. It is
                found by search over the same month-by-month simulation that draws the charts.
              </p>
              <p>
                <b>Bridge capital</b> uses the CPF LIFE start age as the target; <b>total capital</b> uses
                your planning age ({plan.planningAge}). CPF balances are never counted as accessible —
                they enter only as the 55 withdrawal and CPF LIFE income, so nothing is counted twice.
              </p>
              <p>CPF LIFE is a level nominal payout, so its real value falls with inflation over time.</p>
            </Explainer>
          </div>
        </div>
      </div>
    </>
  );
}
