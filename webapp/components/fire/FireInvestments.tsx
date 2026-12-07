"use client";

import { useMemo, useState } from "react";
import type { ChartData } from "chart.js";
import { ChartBox } from "@/components/ChartBox";
import { CardHeader } from "@/components/ui/CardHeader";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { netReturn } from "@/lib/fire/math";
import { simulateFire } from "@/lib/fire/simulate";
import type { FireCtx } from "./FirePage";
import { Explainer, FIRE_COLORS, RangeField, SourceTag, money, moneyChartOptions, pctFlex } from "./shared";

type Basis = "real" | "nominal";

export function FireInvestments({ ctx }: { ctx: FireCtx }) {
  const { plan, update, result: r, snapshot } = ctx;
  const [basis, setBasis] = useState<Basis>("real");
  const accum = useMemo(() => r.sim.years.filter((y) => y.phase === "accumulate"), [r.sim.years]);
  const start = Math.max(0, snapshot.accessible.total);
  const atRet = accum[accum.length - 1];
  const yearsToRet = Math.max(0, plan.retirementAge - r.ageNow);

  const feeDrag = useMemo(() => {
    const noFee = simulateFire({ ...r.simInput, fee: 0 });
    return Math.max(0, noFee.portfolioAtRetirementReal - r.sim.portfolioAtRetirementReal);
  }, [r.simInput, r.sim.portfolioAtRetirementReal]);

  const stacked = useMemo(() => {
    const ages = [Math.floor(r.ageNow), ...accum.map((y) => Math.round(y.age))];
    const conv = (v: number, age: number) =>
      basis === "real" ? v / Math.pow(1 + plan.inflation, Math.max(0, age - r.ageNow)) : v;
    const rows = [{ age: r.ageNow, contributions: 0, growth: 0 }, ...accum];
    const data: ChartData<"bar"> = {
      labels: ages.map(String),
      datasets: [
        {
          label: "Starting balance",
          data: rows.map((y) => conv(start, y.age)),
          backgroundColor: FIRE_COLORS.sky,
          borderColor: "#fff",
          borderWidth: { top: 2, right: 0, bottom: 0, left: 0 },
          borderRadius: 2,
        },
        {
          label: "Contributions",
          data: rows.map((y) => conv(y.contributions, y.age)),
          backgroundColor: FIRE_COLORS.gold,
          borderColor: "#fff",
          borderWidth: { top: 2, right: 0, bottom: 0, left: 0 },
          borderRadius: 2,
        },
        {
          label: "Investment growth",
          data: rows.map((y) => conv(Math.max(0, y.growth), y.age)),
          backgroundColor: FIRE_COLORS.moss,
          borderRadius: 3,
        },
      ],
    };
    return data;
  }, [accum, basis, start, r.ageNow, plan.inflation]);

  const lines = useMemo(() => {
    const years = r.sim.years.filter((y) => y.age <= Math.min(plan.planningAge, 90));
    const labels = [String(Math.floor(r.ageNow)), ...years.map((y) => String(Math.round(y.age)))];
    const data: ChartData<"line"> = {
      labels,
      datasets: [
        {
          label: "Today’s dollars",
          data: [start, ...years.map((y) => y.portfolioReal)],
          borderColor: FIRE_COLORS.moss,
          backgroundColor: FIRE_COLORS.mossFill,
          fill: true,
          borderWidth: 2,
          pointRadius: 0,
          tension: 0.25,
        },
        {
          label: "Future (nominal) dollars",
          data: [start, ...years.map((y) => y.portfolio)],
          borderColor: FIRE_COLORS.gold,
          borderDash: [6, 4],
          borderWidth: 2,
          pointRadius: 0,
          tension: 0.25,
        },
      ],
    };
    return data;
  }, [r.sim.years, r.ageNow, start, plan.planningAge]);

  const scen = useMemo(() => {
    const by = Object.fromEntries(r.scenarios.map((s) => [s.key, s]));
    const base = by.base!;
    const years = base.sim.years.filter((y) => y.phase === "accumulate");
    const labels = [String(Math.floor(r.ageNow)), ...years.map((y) => String(Math.round(y.age)))];
    const series = (key: "conservative" | "base" | "optimistic") => [
      start,
      ...by[key]!.sim.years.filter((y) => y.phase === "accumulate").map((y) => y.portfolioReal),
    ];
    const data: ChartData<"line"> = {
      labels,
      datasets: [
        { label: "Base", data: series("base"), borderColor: FIRE_COLORS.moss, borderWidth: 2.5, pointRadius: 0, tension: 0.25 },
        { label: "Conservative", data: series("conservative"), borderColor: FIRE_COLORS.gold, borderDash: [6, 4], borderWidth: 2, pointRadius: 0, tension: 0.25 },
        { label: "Optimistic", data: series("optimistic"), borderColor: FIRE_COLORS.sky, borderDash: [2, 3], borderWidth: 2, pointRadius: 0, tension: 0.25 },
      ],
    };
    return { data, by };
  }, [r.scenarios, r.ageNow, start]);

  const totalContrib = atRet?.contributions ?? 0;
  const totalGrowth = atRet ? Math.max(0, atRet.growth) : 0;
  const projectedNominal = r.sim.portfolioAtRetirement;
  const projectedReal = r.sim.portfolioAtRetirementReal;

  return (
    <div className="fire-two">
      <div className="card fire-controls">
        <div className="card-head">
          <div className="card-head-text">
            <h3>Investment assumptions</h3>
            <div className="card-sub">Accessible portfolio only — CPF and SRS are projected separately.</div>
          </div>
        </div>
        <div className="fire-kv fire-kv--start">
          <div>
            <span>Starting portfolio</span>
            <b>
              {money(start)} <SourceTag source={snapshot.isSample ? "sample" : "actual"} />
            </b>
          </div>
        </div>
        <RangeField
          label="Monthly investing"
          kind="money"
          value={Math.round(snapshot.monthlyContribution.value)}
          min={0}
          max={Math.max(10_000, Math.ceil(snapshot.monthlyContribution.value / 1_000) * 1_000)}
          step={50}
          onChange={(v) => update({ monthlyContribution: v })}
          hint={plan.monthlyContribution == null ? "From your Budget" : (
            <button type="button" className="fire-link" onClick={() => update({ monthlyContribution: null })}>Use Budget</button>
          )}
        />
        <RangeField
          label="Yearly increase in investing"
          kind="pct"
          value={plan.contributionGrowth}
          min={0}
          max={0.1}
          step={0.005}
          onChange={(v) => update({ contributionGrowth: v })}
          hint="Raise contributions with pay rises."
        />
        <RangeField
          label="Expected return (before fees)"
          kind="pct"
          value={plan.expectedReturn}
          min={0}
          max={0.12}
          step={0.0025}
          onChange={(v) => update({ expectedReturn: v })}
        />
        <RangeField
          label="Annual fees"
          kind="pct"
          value={plan.investmentFee}
          min={0}
          max={0.025}
          step={0.0005}
          onChange={(v) => update({ investmentFee: v })}
          hint="Fund expense ratios, platform and advisory fees."
        />
        <RangeField
          label="Inflation"
          kind="pct"
          value={plan.inflation}
          min={0}
          max={0.06}
          step={0.0025}
          onChange={(v) => update({ inflation: v })}
        />
        <div className="fire-kv">
          <div><span>Return after fees</span><b>{pctFlex(netReturn(plan.expectedReturn, plan.investmentFee))}</b></div>
          <div><span>After fees and inflation</span><b>{pctFlex(r.realNetReturn)}</b></div>
        </div>
      </div>

      <div className="fire-stack">
        <div className="grid g3 fire-tiles">
          <div className="stat fire-tile fire-tile--accent">
            <div className="fire-tile-top"><span className="lbl">At {plan.retirementAge}, today’s $</span></div>
            <div className="val">{money(projectedReal)}</div>
            <div className="note">{money(projectedNominal)} in future dollars</div>
          </div>
          <div className="stat fire-tile">
            <div className="fire-tile-top"><span className="lbl">Contributions vs growth</span></div>
            <div className="val">{money(totalContrib)} <small>/ {money(totalGrowth)}</small></div>
            <div className="note">Nominal, over {Math.round(yearsToRet)} years</div>
          </div>
          <div className="stat fire-tile">
            <div className="fire-tile-top"><span className="lbl">Fees cost you</span></div>
            <div className="val neg">{money(feeDrag)}</div>
            <div className="note">Today’s $ by {plan.retirementAge}, at {pctFlex(plan.investmentFee)} a year</div>
          </div>
        </div>

        <div className="card">
          <CardHeader
            title="What builds your portfolio"
            subtitle={`Until you retire at ${plan.retirementAge}`}
            action={
              <SegmentedControl
                options={[
                  { value: "real", label: "Today’s $" },
                  { value: "nominal", label: "Future $" },
                ]}
                value={basis}
                onChange={setBasis}
                label="Dollar basis"
                className="fire-basis"
              />
            }
          />
          {accum.length === 0 ? (
            <p className="card-sub">Your retirement age is now or past — nothing left to accumulate.</p>
          ) : (
            <ChartBox
              type="bar"
              data={stacked as ChartData}
              options={moneyChartOptions({ stacked: true, tooltipTitle: (l) => `Age ${l}` })}
              ariaLabel="Stacked bar chart of starting balance, contributions and investment growth by age"
            />
          )}
        </div>

        <div className="dash-grid">
          <div className="card span-6">
            <CardHeader title="Nominal vs today’s dollars" subtitle="The same portfolio, through retirement" />
            <ChartBox
              type="line"
              data={lines as ChartData}
              options={moneyChartOptions({ tooltipTitle: (l) => `Age ${l}` })}
              ariaLabel="Line chart comparing the portfolio in nominal and inflation-adjusted dollars"
            />
          </div>
          <div className="card span-6">
            <CardHeader title="Three return paths" subtitle="Today’s dollars, until retirement" />
            <ChartBox
              type="line"
              data={scen.data as ChartData}
              options={moneyChartOptions({ tooltipTitle: (l) => `Age ${l}` })}
              ariaLabel="Line chart of conservative, base and optimistic portfolio projections"
            />
            <div className="fire-kv">
              {(["conservative", "base", "optimistic"] as const).map((k) => (
                <div key={k}>
                  <span>{scen.by[k]!.label} · {pctFlex(scen.by[k]!.grossReturn)}</span>
                  <b>{money(scen.by[k]!.sim.portfolioAtRetirementReal)}</b>
                </div>
              ))}
            </div>
          </div>
        </div>

        <Explainer>
          <p>
            Each month: portfolio × (1 + monthly rate) + contribution, where the monthly rate is
            ((1 + return) × (1 − fee))<sup>1/12</sup> − 1. Contributions rise once a year by the increase you set.
          </p>
          <p>
            Today’s dollars = future dollars ÷ (1 + inflation)<sup>years</sup>. Inflation is applied
            only in this conversion, never also to the return, so nothing is counted twice.
          </p>
          <p>Conservative and optimistic paths shift return and inflation by the amounts on the Scenarios tab.</p>
        </Explainer>
      </div>
    </div>
  );
}
