"use client";

import { useMemo } from "react";
import type { ChartData } from "chart.js";
import { ChartBox } from "@/components/ChartBox";
import { CardHeader } from "@/components/ui/CardHeader";
import type { ScenarioKey } from "@/lib/fire/engine";
import { PlanControls, type FireCtx } from "./FirePage";
import { Explainer, FIRE_COLORS, RangeField, ageLabel, indexForAge, markerPlugin, money, moneyChartOptions, pctFlex } from "./shared";

const STYLE: Record<ScenarioKey, { color: string; dash: number[]; width: number }> = {
  base: { color: FIRE_COLORS.moss, dash: [], width: 2.5 },
  conservative: { color: FIRE_COLORS.gold, dash: [6, 4], width: 2 },
  optimistic: { color: FIRE_COLORS.sky, dash: [2, 3], width: 2 },
};

export function FireScenarios({ ctx }: { ctx: FireCtx }) {
  const { plan, update, result: r } = ctx;
  const ordered = useMemo(
    () => (["conservative", "base", "optimistic"] as const).map((k) => r.scenarios.find((s) => s.key === k)!),
    [r.scenarios]
  );

  const chart = useMemo(() => {
    const base = ordered[1]!;
    const years = base.sim.years.filter((y) => y.age <= Math.min(plan.planningAge, 90));
    const ages = years.map((y) => y.age);
    const datasets: ChartData<"line">["datasets"] = [
      ...(["base", "conservative", "optimistic"] as const).map((k) => {
        const s = r.scenarios.find((x) => x.key === k)!;
        return {
          label: `${s.label} (${pctFlex(s.grossReturn)} return, ${pctFlex(s.inflation)} inflation)`,
          data: s.sim.years.filter((y) => y.age <= Math.min(plan.planningAge, 90)).map((y) => y.portfolioReal),
          borderColor: STYLE[k].color,
          borderDash: STYLE[k].dash,
          borderWidth: STYLE[k].width,
          pointRadius: 0,
          tension: 0.25,
        };
      }),
    ];
    const markers = [
      { index: indexForAge(ages, plan.retirementAge), label: `Retire ${plan.retirementAge}`, color: FIRE_COLORS.ink },
      { index: indexForAge(ages, plan.cpf.lifeStartAge), label: `CPF LIFE ${plan.cpf.lifeStartAge}`, color: FIRE_COLORS.gold },
    ];
    return { data: { labels: ages.map((a) => String(Math.round(a))), datasets } as ChartData<"line">, markers };
  }, [ordered, r.scenarios, plan.planningAge, plan.retirementAge, plan.cpf.lifeStartAge]);

  const setDelta = (key: "conservative" | "optimistic", patch: Partial<{ returnDelta: number; inflationDelta: number }>) =>
    update((p) => ({ ...p, scenarios: { ...p.scenarios, [key]: { ...p.scenarios[key], ...patch } } }));

  return (
    <div className="fire-two">
      <div className="fire-stack">
        <PlanControls ctx={ctx} title="Base case" />
        <div className="card fire-controls">
          <div className="card-head">
            <div className="card-head-text">
              <h3>Scenario spreads</h3>
              <div className="card-sub">How far each case moves from the base case.</div>
            </div>
          </div>
          <RangeField
            label="Conservative: return change"
            kind="pct"
            value={plan.scenarios.conservative.returnDelta}
            min={-0.05}
            max={0}
            step={0.0025}
            onChange={(v) => setDelta("conservative", { returnDelta: v })}
          />
          <RangeField
            label="Conservative: inflation change"
            kind="pct"
            value={plan.scenarios.conservative.inflationDelta}
            min={0}
            max={0.03}
            step={0.0025}
            onChange={(v) => setDelta("conservative", { inflationDelta: v })}
          />
          <RangeField
            label="Optimistic: return change"
            kind="pct"
            value={plan.scenarios.optimistic.returnDelta}
            min={0}
            max={0.05}
            step={0.0025}
            onChange={(v) => setDelta("optimistic", { returnDelta: v })}
          />
          <RangeField
            label="Optimistic: inflation change"
            kind="pct"
            value={plan.scenarios.optimistic.inflationDelta}
            min={-0.02}
            max={0}
            step={0.0025}
            onChange={(v) => setDelta("optimistic", { inflationDelta: v })}
          />
        </div>
      </div>

      <div className="fire-stack">
        <div className="grid g3 fire-tiles">
          {ordered.map((s) => {
            const age = s.cpfAwareAge ?? s.classicAge;
            return (
              <div key={s.key} className={`stat fire-tile fire-scen fire-scen--${s.key} ${s.key === "base" ? "fire-tile--accent" : ""}`}>
                <div className="fire-tile-top">
                  <span className="lbl">
                    <i className="fire-swatch" style={{ background: STYLE[s.key].color }} aria-hidden="true" />
                    {s.label}
                  </span>
                </div>
                <div className="val">{age == null ? "75+" : `Age ${ageLabel(Math.ceil(age))}`}</div>
                <div className="note">
                  {s.sim.depletedAtAge == null
                    ? `Plan at ${plan.retirementAge} lasts past ${plan.planningAge}`
                    : `Plan at ${plan.retirementAge} runs out at ${ageLabel(s.sim.depletedAtAge)}`}
                </div>
              </div>
            );
          })}
        </div>

        <div className="card">
          <CardHeader title="Portfolio under each scenario" subtitle="Accessible portfolio, today’s dollars" />
          <ChartBox
            type="line"
            data={chart.data as ChartData}
            options={moneyChartOptions({ tooltipTitle: (l) => `Age ${l}` })}
            plugins={[markerPlugin(chart.markers)]}
            ariaLabel="Line chart of the accessible portfolio under conservative, base and optimistic scenarios"
          />
        </div>

        <div className="card">
          <CardHeader title="Side by side" subtitle={`Retiring at ${plan.retirementAge}, spending ${money(r.annualExpensesAtRetirement)} a year (today’s $)`} />
          <div className="fire-table-wrap">
            <table className="fire-table">
              <thead>
                <tr>
                  <th scope="col" />
                  {ordered.map((s) => (
                    <th key={s.key} scope="col" className="num">{s.label}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                <Row label="Return (before fees)" values={ordered.map((s) => pctFlex(s.grossReturn))} />
                <Row label="Inflation" values={ordered.map((s) => pctFlex(s.inflation))} />
                <Row label="FIRE number" values={ordered.map((s) => money(s.fireNumber))} />
                <Row label="Classic FIRE age" values={ordered.map((s) => (s.classicAge == null ? "80+" : ageLabel(Math.ceil(s.classicAge))))} />
                <Row label="FIRE age with CPF & SRS" values={ordered.map((s) => (s.cpfAwareAge == null ? "75+" : ageLabel(s.cpfAwareAge)))} />
                <Row label={`Portfolio at ${plan.retirementAge}`} values={ordered.map((s) => money(s.sim.portfolioAtRetirementReal))} />
                <Row label={`Needed at ${plan.retirementAge}`} values={ordered.map((s) => money(s.requiredReal))} />
                <Row
                  label="Surplus / shortfall"
                  values={ordered.map((s) => {
                    const d = s.sim.portfolioAtRetirementReal - s.requiredReal;
                    return d >= 0 ? `+${money(d)}` : money(d);
                  })}
                  tone={ordered.map((s) => (s.sim.portfolioAtRetirementReal >= s.requiredReal ? "pos" : "neg"))}
                />
                <Row label={`Left at ${plan.planningAge}`} values={ordered.map((s) => money(s.sim.endPortfolioReal))} />
              </tbody>
            </table>
          </div>
          <Explainer>
            <p>
              Each scenario reruns the full plan — contributions, CPF, SRS, the 55 withdrawal and CPF
              LIFE — with the return and inflation shifted. Healthcare inflation moves with general
              inflation. All money is in today’s dollars.
            </p>
            <p>
              The FIRE number barely moves between scenarios because it is in today’s dollars: higher
              inflation doesn’t change what your lifestyle costs in today’s money, it lowers the real
              return your portfolio earns and erodes the real value of CPF LIFE’s level payout.
            </p>
            <p>
              These are deterministic paths, not probabilities: real markets vary year to year, and a
              bad first few years of retirement hurts more than the average suggests. Use the 25% fall
              test on the Bridge tab to see that risk.
            </p>
          </Explainer>
        </div>
      </div>
    </div>
  );
}

function Row({ label, values, tone }: { label: string; values: string[]; tone?: string[] }) {
  return (
    <tr>
      <th scope="row">{label}</th>
      {values.map((v, i) => (
        <td key={i} className={`num ${tone?.[i] ?? ""}`}>{v}</td>
      ))}
    </tr>
  );
}
