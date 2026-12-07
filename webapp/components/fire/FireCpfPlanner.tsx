"use client";

import { useContext, useMemo, useState } from "react";
import type { ChartData } from "chart.js";
import { ChartBox } from "@/components/ChartBox";
import { DecimalInput } from "@/components/DecimalInput";
import { CardHeader } from "@/components/ui/CardHeader";
import { AppDataContext } from "@/contexts/app-data-contexts";
import { FIRE_SOURCES, PUBLISHED_RETIREMENT_SUMS, SRS_RULES } from "@/lib/fire/assumptions";
import { estimateCpfLifeMonthly } from "@/lib/fire/cpf";
import { notifySaveFailed } from "@/lib/ui/notify";
import type { FireCtx } from "./FirePage";
import {
  Explainer,
  FIRE_COLORS,
  RangeField,
  SourceTag,
  TargetMeter,
  indexForAge,
  markerPlugin,
  money,
  moneyChartOptions,
  moneyFull,
  pctFlex,
} from "./shared";

export function FireCpfPlanner({ ctx }: { ctx: FireCtx }) {
  const { plan, update, result: r, snapshot } = ctx;
  const cpf = r.cpf;
  const sums = cpf.sums;
  const lifeOption = r.cpfLifeOptions.find((o) => o.startAge === plan.cpf.lifeStartAge);
  const published = PUBLISHED_RETIREMENT_SUMS[r.cohortYear] != null;

  const chart = useMemo(() => {
    // From CPF LIFE start the RA becomes the annuity, so balances are shown up to that age.
    const rows = cpf.rows.filter((x) => x.age <= plan.cpf.lifeStartAge);
    const ages = rows.map((x) => x.age);
    const data: ChartData<"bar"> = {
      labels: ages.map((a) => String(Math.round(a))),
      datasets: [
        { label: "Ordinary (OA)", data: rows.map((x) => x.oa), backgroundColor: FIRE_COLORS.moss, borderColor: "#fff", borderWidth: { top: 2, right: 0, bottom: 0, left: 0 }, borderRadius: 2 },
        { label: "MediSave (MA)", data: rows.map((x) => x.ma), backgroundColor: FIRE_COLORS.gold, borderColor: "#fff", borderWidth: { top: 2, right: 0, bottom: 0, left: 0 }, borderRadius: 2 },
        { label: "Special / Retirement (SA → RA)", data: rows.map((x) => x.sa + x.ra), backgroundColor: FIRE_COLORS.sky, borderRadius: 3 },
      ],
    };
    const markers = [
      { index: indexForAge(ages, plan.retirementAge), label: `Stop work ${plan.retirementAge}`, color: FIRE_COLORS.moss },
      { index: indexForAge(ages, 55), label: "RA at 55", color: FIRE_COLORS.ink },
      { index: indexForAge(ages, plan.cpf.lifeStartAge), label: `CPF LIFE ${plan.cpf.lifeStartAge}`, color: FIRE_COLORS.gold },
    ].filter((m, i, all) => all.findIndex((x) => x.index === m.index) === i);
    return { data, markers };
  }, [cpf.rows, plan.retirementAge, plan.cpf.lifeStartAge]);

  const lifeChart = useMemo(() => {
    const data: ChartData<"bar"> = {
      labels: r.cpfLifeOptions.map((o) => String(o.startAge)),
      datasets: [
        {
          label: "Monthly payout (future $)",
          data: r.cpfLifeOptions.map((o) => o.monthlyNominal),
          backgroundColor: r.cpfLifeOptions.map((o) => (o.startAge === plan.cpf.lifeStartAge ? FIRE_COLORS.moss : FIRE_COLORS.goldFill)),
          borderColor: r.cpfLifeOptions.map((o) => (o.startAge === plan.cpf.lifeStartAge ? FIRE_COLORS.moss : FIRE_COLORS.gold)),
          borderWidth: 1,
          borderRadius: 4,
        },
      ],
    };
    return data;
  }, [r.cpfLifeOptions, plan.cpf.lifeStartAge]);

  const raValue = cpf.raAt55 ?? cpf.raForLife;
  const meterMax = Math.max(sums.ers, raValue) * 1.06;

  return (
    <>
      <div className="callout fire-lock" role="note">
        <span className="ico">Locked</span>
        <span>
          <b>CPF can’t fund an early retirement.</b> OA, SA and MA stay locked until 55. At 55 your
          Retirement Account is set aside for CPF LIFE, which pays out from age 65–70 (you’ve chosen {plan.cpf.lifeStartAge}).
          Only the amount above your retirement sum — or $5,000 — can come out at 55. The bridge from
          your retirement age to then has to come from your own investments.
        </span>
      </div>

      <div className="fire-two">
        <div className="fire-stack">
          <CpfBalancesCard ctx={ctx} />
          <div className="card fire-controls">
            <div className="card-head">
              <div className="card-head-text">
                <h3>CPF assumptions</h3>
                <div className="card-sub">Contributions stop when you stop working at {plan.retirementAge}.</div>
              </div>
            </div>
            <RangeField
              label="Salary growth a year"
              kind="pct"
              value={plan.salaryGrowth}
              min={0}
              max={0.08}
              step={0.005}
              onChange={(v) => update({ salaryGrowth: v })}
              hint={`From ${moneyFull(snapshot.monthlySalary.value)}/mo today. Wage ceiling and age-based rates applied.`}
            />
            <RangeField
              label="OA used for housing a month"
              kind="money"
              value={plan.cpf.housingMonthly}
              min={0}
              max={4_000}
              step={50}
              onChange={(v) => update((p) => ({ ...p, cpf: { ...p.cpf, housingMonthly: v } }))}
              hint="Mortgage paid from OA — most HDB owners do this."
            />
            {plan.cpf.housingMonthly > 0 ? (
              <RangeField
                label="Housing loan paid off at"
                kind="age"
                value={plan.cpf.housingUntilAge}
                min={Math.ceil(r.ageNow)}
                max={70}
                step={1}
                onChange={(v) => update((p) => ({ ...p, cpf: { ...p.cpf, housingUntilAge: Math.round(v) } }))}
              />
            ) : null}
            <RangeField
              label="Retirement sum growth a year"
              kind="pct"
              value={plan.cpf.retirementSumGrowth}
              min={0}
              max={0.06}
              step={0.0025}
              onChange={(v) => update((p) => ({ ...p, cpf: { ...p.cpf, retirementSumGrowth: v } }))}
              hint="Applied after the last published year (2027)."
            />
            <RangeField
              label="CPF LIFE payout start age"
              kind="age"
              value={plan.cpf.lifeStartAge}
              min={65}
              max={70}
              step={1}
              onChange={(v) => update((p) => ({ ...p, cpf: { ...p.cpf, lifeStartAge: Math.round(v) } }))}
              hint="Each year you defer adds up to 7% to the payout."
            />
            <label className="fire-check fire-check--row">
              <input
                type="checkbox"
                checked={plan.cpf.withdrawAt55}
                onChange={(e) => update((p) => ({ ...p, cpf: { ...p.cpf, withdrawAt55: e.target.checked } }))}
              />
              <span>Move what I can withdraw at 55 into my portfolio</span>
            </label>
          </div>
          <SrsCard ctx={ctx} />
        </div>

        <div className="fire-stack">
          <div className="card">
            <CardHeader
              title="CPF balances by age"
              subtitle={`Nominal dollars, to CPF LIFE at ${plan.cpf.lifeStartAge}. Interest credited each December, extra interest included.`}
            />
            <ChartBox
              type="bar"
              data={chart.data as ChartData}
              options={moneyChartOptions({ stacked: true, tooltipTitle: (l) => `Age ${l}` })}
              plugins={[markerPlugin(chart.markers)]}
              ariaLabel="Stacked bar chart of CPF OA, MediSave and Special or Retirement Account balances by age"
            />
          </div>

          <div className="card">
            <CardHeader
              title="Retirement Account at 55"
              subtitle={`Your cohort turns 55 in ${r.cohortYear}${published ? " (published sums)" : " (sums projected)"}`}
            />
            <div className="fire-ra-head">
              <div>
                <div className="hero-label">Projected RA at 55</div>
                <div className="fire-big">{money(raValue)}</div>
              </div>
              <div className="fire-ra-verdict">
                {cpf.metFrs ? (
                  <span className="pos">Meets the Full Retirement Sum</span>
                ) : raValue >= sums.brs ? (
                  <span>Above Basic, below Full</span>
                ) : (
                  <span className="neg">Below the Basic Retirement Sum</span>
                )}
                <small>Withdrawable at 55: {money(cpf.withdrawalAt55)}</small>
              </div>
            </div>
            <TargetMeter
              value={raValue}
              max={meterMax}
              ticks={[
                { at: sums.brs, label: "BRS", sub: money(sums.brs) },
                { at: sums.frs, label: "FRS", sub: money(sums.frs) },
                { at: sums.ers, label: "ERS", sub: money(sums.ers) },
              ]}
              label={`Retirement Account at 55 of ${money(raValue)} against the Basic, Full and Enhanced Retirement Sums`}
            />
            <div className="fire-table-wrap">
              <table className="fire-table">
                <thead>
                  <tr>
                    <th scope="col">Retirement sum</th>
                    <th scope="col" className="num">{r.cohortYear}</th>
                    <th scope="col" className="num">Est. CPF LIFE at 65</th>
                  </tr>
                </thead>
                <tbody>
                  <tr><th scope="row">Basic (BRS)</th><td className="num">{moneyFull(sums.brs)}</td><td className="num">{money(estimateAt(sums.brs, sums.frs))}/mo</td></tr>
                  <tr><th scope="row">Full (FRS)</th><td className="num">{moneyFull(sums.frs)}</td><td className="num">{money(estimateAt(sums.frs, sums.frs))}/mo</td></tr>
                  <tr><th scope="row">Enhanced (ERS)</th><td className="num">{moneyFull(sums.ers)}</td><td className="num">{money(estimateAt(sums.ers, sums.frs))}/mo</td></tr>
                </tbody>
              </table>
            </div>
            <p className="card-sub">
              Sums for 2025–2027 are published by CPF; later cohorts grow at {pctFlex(plan.cpf.retirementSumGrowth)} a year.
              Payout estimates scale CPF’s published Standard Plan figures to your cohort.
            </p>
          </div>

          <div className="card">
            <CardHeader title="CPF LIFE: when to start" subtitle="Estimated Standard Plan payout by start age" />
            <ChartBox
              type="bar"
              data={lifeChart as ChartData}
              options={moneyChartOptions({ legend: false, xTitle: "Start age", tooltipTitle: (l) => `Start at ${l}` })}
              ariaLabel="Bar chart of estimated monthly CPF LIFE payout for start ages 65 to 70"
            />
            <div className="fire-table-wrap">
              <table className="fire-table">
                <thead>
                  <tr>
                    <th scope="col">Start age</th>
                    <th scope="col" className="num">Monthly (future $)</th>
                    <th scope="col" className="num">Monthly (today’s $)</th>
                    <th scope="col" className="num">Total by {plan.planningAge}</th>
                  </tr>
                </thead>
                <tbody>
                  {r.cpfLifeOptions.map((o) => (
                    <tr key={o.startAge} className={o.startAge === plan.cpf.lifeStartAge ? "on" : ""}>
                      <th scope="row">
                        <button
                          type="button"
                          className="fire-link"
                          aria-pressed={o.startAge === plan.cpf.lifeStartAge}
                          onClick={() => update((p) => ({ ...p, cpf: { ...p.cpf, lifeStartAge: o.startAge } }))}
                        >
                          {o.startAge}
                        </button>
                      </th>
                      <td className="num">{moneyFull(o.monthlyNominal)}</td>
                      <td className="num">{moneyFull(o.monthlyRealAtStart)}</td>
                      <td className="num">{money(o.totalToPlanningAge)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="card-sub">
              {lifeOption
                ? `Starting at ${lifeOption.startAge}: about ${moneyFull(lifeOption.monthlyNominal)} a month, worth ${moneyFull(lifeOption.monthlyRealAtStart)} in today’s dollars. `
                : ""}
              Standard Plan payouts are level; the Escalating Plan starts ~20% lower and rises 2% a year.
            </p>
            <Explainer title="How CPF is projected">
              <p>
                Monthly contributions use CPF’s age-based rates and allocations up to the Ordinary Wage
                ceiling, until your retirement age. Interest: OA 2.5%, SA/MA/RA 4%, plus extra interest of 1%
                on the first $60,000 (from 55: 2% on the first $30,000 and 1% on the next $30,000), with
                OA counted up to $20,000. Credited in December. MediSave is capped at the
                Basic Healthcare Sum; the overflow goes to SA (then OA).
              </p>
              <p>
                At 55 the RA is formed from SA, then OA, up to the Full Retirement Sum. If it’s met, the
                rest of OA can be withdrawn; if not, $5,000. CPF LIFE payouts are estimated from the RA
                and grow by up to 7% for each year you defer past 65 (max 70).
              </p>
              <p>
                Sources:{" "}
                <a href={FIRE_SOURCES.retirementSums.url} target="_blank" rel="noreferrer">CPF retirement sums</a>,{" "}
                <a href={FIRE_SOURCES.cpfLifePayouts.url} target="_blank" rel="noreferrer">CPF LIFE</a>,{" "}
                <a href={FIRE_SOURCES.interest.url} target="_blank" rel="noreferrer">CPF interest rates</a>.
              </p>
            </Explainer>
          </div>
        </div>
      </div>
    </>
  );
}

/** Same anchor-based estimate the engine uses, for a start at 65. */
function estimateAt(ra: number, frs: number): number {
  return estimateCpfLifeMonthly(ra, frs, 65);
}

function CpfBalancesCard({ ctx }: { ctx: FireCtx }) {
  const { snapshot } = ctx;
  const appData = useContext(AppDataContext);
  const canSave = Boolean(appData?.configured) && !snapshot.isSample;
  const cur = snapshot.cpf.value;
  const [draft, setDraft] = useState<{ oa: number; sa: number; ma: number } | null>(null);
  const [saving, setSaving] = useState(false);

  const save = async () => {
    if (!draft || !appData) return;
    setSaving(true);
    try {
      await appData.saveProfile(draft);
      setDraft(null);
      console.info("[FireCpfPlanner] CPF balances saved");
    } catch (e) {
      console.error("[FireCpfPlanner] CPF save failed", e);
      notifySaveFailed("your CPF balances", e);
    } finally {
      setSaving(false);
    }
  };

  const rows: { key: "oa" | "sa" | "ma"; label: string }[] = [
    { key: "oa", label: "Ordinary Account" },
    { key: "sa", label: "Special Account" },
    { key: "ma", label: "MediSave Account" },
  ];

  return (
    <div className="card">
      <CardHeader
        title="CPF balances today"
        subtitle={snapshot.cpf.source === "missing" ? "Not entered yet — add them from your CPF statement." : "Shared with CPF Outlook"}
        action={<SourceTag source={snapshot.isSample ? "sample" : snapshot.cpf.source} />}
      />
      <div className="fire-kv">
        {rows.map((row) => (
          <div key={row.key}>
            <span>{row.label}</span>
            {draft ? (
              <span className="fire-field-box fire-field-box--sm">
                <span aria-hidden="true">$</span>
                <DecimalInput
                  value={draft[row.key]}
                  min={0}
                  max={5_000_000}
                  step={1}
                  aria-label={`${row.label} balance`}
                  onChange={(v) => setDraft((d) => (d ? { ...d, [row.key]: Math.max(0, v) } : d))}
                />
              </span>
            ) : (
              <b>{moneyFull(cur[row.key])}</b>
            )}
          </div>
        ))}
      </div>
      <div className="fire-actions">
        {draft ? (
          <>
            <button type="button" className="btn sm" onClick={save} disabled={saving} data-loading={saving}>
              {saving ? "Saving…" : "Save balances"}
            </button>
            <button type="button" className="btn ghost sm" onClick={() => setDraft(null)} disabled={saving}>
              Cancel
            </button>
          </>
        ) : canSave ? (
          <button type="button" className="btn ghost sm" onClick={() => setDraft({ ...cur })}>
            Update balances
          </button>
        ) : (
          <span className="card-sub">
            {snapshot.isSample ? "Sample balances — switch to your records to edit." : "Sign in to save balances."}
          </span>
        )}
      </div>
    </div>
  );
}

function SrsCard({ ctx }: { ctx: FireCtx }) {
  const { plan, update, result: r } = ctx;
  const setSrs = (patch: Partial<typeof plan.srs>) => update((p) => ({ ...p, srs: { ...p.srs, ...patch } }));
  return (
    <div className="card fire-controls">
      <div className="card-head">
        <div className="card-head-text">
          <h3>SRS</h3>
          <div className="card-sub">Supplementary Retirement Scheme — entered here, kept separate from your portfolio.</div>
        </div>
        <SourceTag source="manual" />
      </div>
      <RangeField
        label="SRS balance today"
        kind="money"
        value={plan.srs.balance}
        min={0}
        max={Math.max(500_000, Math.ceil(plan.srs.balance / 50_000) * 50_000)}
        step={500}
        onChange={(v) => setSrs({ balance: v })}
      />
      <RangeField
        label="Yearly SRS contribution"
        kind="money"
        value={plan.srs.annualContribution}
        min={0}
        max={SRS_RULES.annualCapCitizenPr}
        step={100}
        onChange={(v) => setSrs({ annualContribution: v })}
        hint={`Cap ${moneyFull(SRS_RULES.annualCapCitizenPr)} a year for citizens and PRs. Stops at retirement.`}
      />
      <RangeField
        label="Start SRS withdrawals at"
        kind="age"
        value={plan.srs.accessAge}
        min={62}
        max={75}
        step={1}
        onChange={(v) => setSrs({ accessAge: Math.round(v) })}
        hint={`Penalty-free from your statutory retirement age (${SRS_RULES.statutoryRetirementAgeFromJul2026} for accounts opened from Jul 2026); spread over ${SRS_RULES.spreadYears} years, 50% taxable.`}
      />
      <RangeField
        label="Tax rate on the taxable half"
        kind="pct"
        value={plan.srs.effectiveTaxRate}
        min={0}
        max={0.24}
        step={0.005}
        onChange={(v) => setSrs({ effectiveTaxRate: v })}
        hint="Drawing under ~$40k a year (taxable $20k) is usually tax-free."
      />
      <div className="fire-kv">
        <div>
          <span>Projected SRS at {plan.retirementAge}</span>
          <b>{money(r.sim.srsAtRetirement)}</b>
        </div>
      </div>
    </div>
  );
}
