"use client";

import Link from "next/link";
import { useDeferredValue, useMemo, useState, type ReactNode } from "react";
import type { ChartData, ChartOptions } from "chart.js";
import { ChartBox } from "@/components/ChartBox";
import { DecimalInput } from "@/components/DecimalInput";
import { LoadErrorCallout } from "@/components/app/LoadErrorCallout";
import { CardHeader } from "@/components/ui/CardHeader";
import { Skeleton } from "@/components/ui/States";
import { addMonthsYm } from "@/lib/finance/calendar";
import { cpfEmp } from "@/lib/finance/cpf";
import { formatMonthLabel } from "@/lib/finance/helpers";
import { schemeComputedAmount } from "@/lib/finance/bto-schemes";
import {
  compareBtoPrices,
  defaultScenarioPrices,
  fireAgeOf,
  scenarioRow,
  type BtoPriceScenario,
} from "@/lib/fire/bto-scenarios";
import { runFireEngine, type FireResult } from "@/lib/fire/engine";
import { autoHousingShare, CPF_HOUSING_ACCRUED_RATE, type FireHousing } from "@/lib/fire/housing";
import { MONETISE_AGE_RANGE, type FireHousingSettings } from "@/lib/fire/plan";
import type { FireCtx } from "./FirePage";
import {
  Explainer,
  FIRE_COLORS,
  RangeField,
  ageLabel,
  indexForAge,
  markerPlugin,
  money,
  moneyChartOptions,
  moneyFull,
  pct,
  pctFlex,
} from "./shared";

/**
 * BTO & home: how the flat in the BTO planner changes the FIRE plan. Every flat figure comes from
 * the BTO planner (ctx.bto.plan, via resolveBtoPlan); this view only adds what FIRE needs on top —
 * your share, timing on the FIRE timeline, CPF OA treatment, net worth and the price what-if.
 */
export function FireHome({ ctx, loading }: { ctx: FireCtx; loading: boolean }) {
  const { bto, snapshot } = ctx;

  if (!ctx.signedIn || snapshot.isSample) {
    return (
      <div className="card">
        <CardHeader title="Your BTO flat" subtitle="Connects the BTO planner to your FIRE plan" />
        <p className="card-sub">
          {snapshot.isSample
            ? "You’re looking at sample figures. Switch back to your records to bring in your BTO plan."
            : "Sign in to bring your BTO plan into the FIRE projection."}
        </p>
      </div>
    );
  }
  if (bto.loadError) {
    return (
      <LoadErrorCallout title="Couldn’t load part of your BTO plan." onRetry={bto.reload}>
        Your shared household plan or your partner’s payments are missing, so the flat isn’t in the
        projection yet and saving what-ifs is turned off.
      </LoadErrorCallout>
    );
  }
  if (!bto.ready || loading) {
    return (
      <div className="card">
        <CardHeader title="Your BTO flat" subtitle="Loading your BTO plan…" />
        <Skeleton width="100%" height={120} />
      </div>
    );
  }
  if (!bto.plan) return <NoPlan ctx={ctx} />;
  return <HomeBody ctx={ctx} />;
}

function NoPlan({ ctx }: { ctx: FireCtx }) {
  return (
    <div className="card">
      <CardHeader title="Your BTO flat" subtitle="No BTO plan with a price yet" />
      <p className="card-sub">
        The FIRE planner reads your flat from the BTO planner — price, grants, loan, key collection and
        how CPF and cash pay for it. Set it up there, or try a price here first.
      </p>
      <div className="fire-inline-fields">
        <RangeField
          label="Try a flat price"
          kind="money"
          value={ctx.bto.draft?.price ?? 0}
          min={0}
          max={1_500_000}
          step={5_000}
          onChange={(v) => ctx.bto.setDraft({ price: Math.max(0, Math.round(v)) })}
          hint="A what-if only, until you save it to your BTO plan."
        />
      </div>
      <Link href="/bto" className="btn sm">
        Open the BTO planner
      </Link>
    </div>
  );
}

function HomeBody({ ctx }: { ctx: FireCtx }) {
  const { bto, plan, update, result: r, snapshot: s } = ctx;
  const b = bto.plan!;
  const h = bto.housing;
  const settings = plan.housing;
  const setH = (patch: Partial<FireHousingSettings>) => update((p) => ({ ...p, housing: { ...p.housing, ...patch } }));

  // What-if comparisons run on the same deferred inputs as the headline result.
  const sources = useDeferredValue(bto.sources);
  const deferredSettings = useDeferredValue(settings);
  const pricesKey = (
    deferredSettings.scenarioPrices.length === 3 ? deferredSettings.scenarioPrices : defaultScenarioPrices(sources.prefs.price)
  ).join(",");
  const prices = useMemo(() => pricesKey.split(",").map(Number), [pricesKey]);
  const noFlat = useMemo(() => runFireEngine({ ...ctx.engineInput, housing: null }, { lite: true }), [ctx.engineInput]);
  const scenarios = useMemo<BtoPriceScenario[]>(() => {
    if (sources.prefs.price <= 0) return [];
    const rows = compareBtoPrices({
      sources,
      settings: { ...deferredSettings, includeBto: true },
      engineInput: ctx.engineInput,
      prices,
    });
    return [scenarioRow("none", "No flat", noFlat, ctx.engineInput.monthlyContribution, null, false), ...rows];
  }, [sources, deferredSettings, ctx.engineInput, noFlat, prices]);

  const todayYm = b.todayYmd.slice(0, 7);
  const monthLabel = (m: number) => formatMonthLabel(addMonthsYm(todayYm, Math.max(0, m)));
  const fireAge = fireAgeOf(r);
  const fireAgeNoFlat = fireAgeOf(noFlat);

  return (
    <>
      <PlanHeader ctx={ctx} />

      {!h ? (
        <div className="card">
          <CardHeader title="Not in the projection" subtitle="Your FIRE figures currently ignore the flat" />
          <label className="fire-check fire-check--row">
            <input type="checkbox" checked={settings.includeBto} onChange={(e) => setH({ includeBto: e.target.checked })} />
            <span>Include my BTO plan in the FIRE projections</span>
          </label>
        </div>
      ) : (
        <>
          <div className="grid g3 fire-tiles">
            <HomeTile
              label="Estimated FIRE age"
              value={ageLabel(fireAge == null ? null : Math.ceil(fireAge))}
              note={
                fireAge != null && fireAgeNoFlat != null
                  ? Math.ceil(fireAge) === Math.ceil(fireAgeNoFlat)
                    ? "Same as without the flat"
                    : `${ageLabel(Math.ceil(fireAgeNoFlat))} without the flat`
                  : "With the flat in the plan"
              }
              accent
            />
            <HomeTile
              label="Your cash still to pay"
              value={money(h.you.cashUpfront + h.you.renovation)}
              note={`Downpayment cash${h.you.renovation > 0 ? " + renovation" : ""}, your ${pct(h.share)} share`}
            />
            <HomeTile label="Your CPF OA still to pay" value={money(h.you.cpfUpfront)} note="Downpayments from your OA (BTO planner)" />
            <HomeTile
              label="Monthly instalment"
              value={money(h.household.mortgage)}
              note={`Household · yours ${money(h.you.mortgageFromOa)} OA + ${money(h.you.mortgageCash)} cash`}
            />
            <HomeTile
              label="Investing before → after keys"
              value={`${money(s.monthlyContribution.value)} → ${money(investAfterKeys(ctx, h))}`}
              note="A month, today’s dollars"
            />
            <HomeTile
              label="Your equity at key collection"
              value={money(h.share * (h.household.downpayment))}
              note="Price less loan · not in accessible FIRE assets"
            />
          </div>

          {r.sim.preRetirementShortfallAge != null ? (
            <div className="callout fire-sample" role="alert">
              <span className="ico">Cash gap</span>
              <span>
                At about {ageLabel(r.sim.preRetirementShortfallAge)} your housing payments need more cash than your
                accessible portfolio holds ({money(r.sim.preRetirementShortfallReal)} in today’s dollars over the plan).
                The BTO planner’s price finder shows which prices CPF and your savings can cover.
              </span>
            </div>
          ) : null}

          <WhatIfCard ctx={ctx} />

          <div className="dash-grid">
            <div className="card span-6">
              <CardHeader title="How the purchase is paid for" subtitle="Price + stamp duty + legal fee, from the BTO planner" />
              <PurchaseChart h={h} />
              <PurchaseList h={h} />
            </div>
            <div className="card span-6">
              <CardHeader title="Monthly cash flow: before vs after keys" subtitle="Your share, a month, today’s dollars" />
              <CashflowChart ctx={ctx} h={h} />
              <CashflowTable ctx={ctx} h={h} />
            </div>
          </div>

          <div className="card">
            <CardHeader title="Purchase timeline" subtitle="What changes before, at and after key collection" />
            <TimelineColumns ctx={ctx} h={h} monthLabel={monthLabel} />
          </div>

          <div className="card">
            <CardHeader
              title="FIRE age by flat price"
              subtitle="Same BTO planner, same FIRE assumptions — only the price changes"
            />
            <PriceScenarios ctx={ctx} rows={scenarios} prices={prices} />
          </div>

          <div className="dash-grid">
            <div className="card span-6">
              <CardHeader title="CPF OA and the flat" subtitle="What stays in CPF, and what the flat uses" />
              <CpfTreatment ctx={ctx} h={h} noFlat={noFlat} />
            </div>
            <div className="card span-6">
              <CardHeader title="Where your wealth sits today" subtitle="Property is counted in net worth, not as FIRE capital" />
              <Allocation ctx={ctx} h={h} />
              <PropertyTable ctx={ctx} h={h} />
            </div>
          </div>

          <div className="card">
            <CardHeader
              title="Long-term wealth"
              subtitle="Accessible portfolio, CPF and your property equity, today’s dollars"
            />
            <WealthChart ctx={ctx} h={h} />
          </div>
        </>
      )}

      <SettingsCard ctx={ctx} />

      <Explainer>
        <ul>
          <li>
            <b>One source of truth.</b> The flat’s price, grants, loan, instalment, key collection date and the
            CPF/cash split at each stage come from the BTO planner’s own calculation — the same function the BTO
            tab runs. Changing them here is a what-if until you save it to the BTO plan.
          </li>
          <li>
            <b>Your share.</b> The BTO planner costs the household. FIRE is personal, so it takes your own OA draws
            as the BTO planner splits them, and your share ({pct(h?.share ?? autoHousingShare(b))}) of cash
            payments, the cash part of the instalment and the equity.
          </li>
          <li>
            <b>CPF and cash are never double-counted.</b> OA paid to the flat leaves your CPF projection; it is not
            also a cash expense. Only the cash part of each payment comes out of your accessible portfolio. The
            CPF your flat uses is in property equity, not in your CPF balance.
          </li>
          <li>
            <b>Timing.</b> Nothing starts before its milestone: downpayments at AFL and key collection, renovation
            at key collection, instalments the month after. Milestones already passed are already in your
            balances and aren’t charged again.
          </li>
          <li>
            <b>After you stop working</b> CPF contributions stop. Instalments keep coming out of OA while it lasts;
            the rest is paid from your portfolio.
          </li>
          <li>
            <b>Property equity</b> = value − outstanding loan. It’s in net worth but never in accessible FIRE assets,
            unless you switch on selling or downgrading. On a sale, CPF used for the flat is refunded to your OA
            with {pctFlex(CPF_HOUSING_ACCRUED_RATE)} accrued interest (capped at the sale proceeds) before any cash
            is released.
          </li>
        </ul>
      </Explainer>
    </>
  );
}

function investAfterKeys(ctx: FireCtx, h: FireHousing): number {
  return h.schedule.investOverride?.monthly ?? ctx.snapshot.monthlyContribution.value + h.you.monthlyCashChangeAfterKeys;
}

function HomeTile({ label, value, note, accent }: { label: string; value: string; note: string; accent?: boolean }) {
  return (
    <div className={`stat fire-tile ${accent ? "fire-tile--accent" : ""}`}>
      <div className="fire-tile-top">
        <span className="lbl">{label}</span>
        <span className="fire-src fire-src--actual">BTO planner</span>
      </div>
      <div className="val">{value}</div>
      <div className="note">{note}</div>
    </div>
  );
}

function PlanHeader({ ctx }: { ctx: FireCtx }) {
  const { bto } = ctx;
  const b = bto.plan!;
  const p = b.prefs;
  const keysLabel = formatMonthLabel(b.milestones.keysYmd.slice(0, 7));
  return (
    <div className="card hero fire-hero">
      <div>
        <div className="hero-label">{p.projectName}</div>
        <div className="hero-value">{moneyFull(p.price)}</div>
        <div className="hero-meta">
          <span>
            {p.loanAtKeys === "bank" ? "Bank" : "HDB"} loan {money(b.result.loan)} at {b.loanTerms.rate}% over{" "}
            {b.loanTerms.tenure} years · keys {p.keysDateActual ? "" : "~"}
            {keysLabel} · 99-year lease
          </span>
        </div>
        <div className="hero-meta">
          <span className="card-sub">
            Read live from your BTO planner{bto.draft ? " (with unsaved what-if changes)" : ""}. Flat type isn’t recorded
            in the BTO planner.
          </span>
        </div>
      </div>
      <div className="hero-metrics">
        <Link href="/bto" className="metric fire-metric-btn">
          <div className="metric-label">Edit the plan</div>
          <div className="metric-value">BTO planner</div>
          <div className="metric-foot">Changes there update this page</div>
        </Link>
      </div>
    </div>
  );
}

/** BTO planner settings as a live what-if (a draft of the BTO plan, saved through the BTO planner). */
function WhatIfCard({ ctx }: { ctx: FireCtx }) {
  const { bto } = ctx;
  const p = bto.draft ?? bto.saved;
  const set = bto.setDraft;
  const bank = p.loanAtKeys === "bank";
  const ehgAuto = schemeComputedAmount("ehg", { tSal: p.tSal, pSal: p.pSal });
  const ehg = p.schemes.ehg;
  return (
    <div className="card fire-controls">
      <div className="card-head">
        <div className="card-head-text">
          <h3>BTO what-if</h3>
          <div className="card-sub">
            These are the BTO planner’s own settings. Move them and every FIRE figure updates; nothing is saved until
            you choose “Save to BTO plan”.
          </div>
        </div>
      </div>
      <div className="fire-two">
        <div>
          <RangeField
            label="Flat price"
            kind="money"
            value={p.price}
            min={200_000}
            max={Math.max(1_500_000, p.price)}
            step={5_000}
            onChange={(v) => set({ price: Math.max(0, Math.round(v)) })}
          />
          <RangeField
            label={bank ? "Bank loan rate" : "HDB loan rate"}
            kind="number"
            value={bank ? p.bankRate : p.rate}
            min={0}
            max={6}
            step={0.05}
            onChange={(v) => set(bank ? { bankRate: v } : { rate: v })}
            hint="% a year"
          />
          <RangeField
            label="Loan tenure"
            kind="age"
            value={bank ? p.bankTenure : p.tenure}
            min={5}
            max={bank ? 30 : 25}
            step={1}
            onChange={(v) => set(bank ? { bankTenure: Math.round(v) } : { tenure: Math.round(v) })}
          />
          <div className="fire-field">
            <div className="fire-field-top">
              <label htmlFor="fire-loan-type">Loan at key collection</label>
              <select
                id="fire-loan-type"
                className="fire-select"
                value={p.loanAtKeys}
                onChange={(e) => set({ loanAtKeys: e.target.value === "bank" ? "bank" : "hdb" })}
              >
                <option value="hdb">HDB loan</option>
                <option value="bank">Bank loan</option>
              </select>
            </div>
          </div>
          <label className="fire-check fire-check--row">
            <input type="checkbox" checked={p.staggered} onChange={(e) => set({ staggered: e.target.checked })} />
            <span>Staggered Downpayment Scheme (5% at AFL, 20% at keys)</span>
          </label>
          <div className="fire-field">
            <div className="fire-field-top">
              <label htmlFor="fire-mop">Minimum occupation period</label>
              <select
                id="fire-mop"
                className="fire-select"
                value={p.mopYears}
                onChange={(e) => set({ mopYears: Number(e.target.value) })}
              >
                {p.mopYears !== 5 && p.mopYears !== 10 ? <option value={p.mopYears}>{p.mopYears} years</option> : null}
                <option value={5}>5 years: Standard</option>
                <option value={10}>10 years: Plus or Prime</option>
              </select>
            </div>
            <div className="fire-field-hint">From key collection. The flat can’t be sold before it ends.</div>
          </div>
        </div>
        <div>
          <RangeField
            label="Housing grant (EHG)"
            kind="money"
            value={!ehg.enabled ? 0 : (ehg.amountOverride ?? ehgAuto)}
            min={0}
            max={120_000}
            step={5_000}
            onChange={(v) => set({ schemes: { ...p.schemes, ehg: { enabled: true, amountOverride: Math.max(0, Math.round(v)) } } })}
            hint={
              <>
                {ehg.amountOverride != null ? "Entered" : ehg.enabled ? "From household income" : "Off"} · auto{" "}
                {money(ehgAuto)}{" "}
                {ehg.amountOverride != null ? (
                  <button
                    type="button"
                    className="fire-link"
                    onClick={() => set({ schemes: { ...p.schemes, ehg: { enabled: true, amountOverride: null } } })}
                  >
                    Use auto
                  </button>
                ) : null}
              </>
            }
          />
          {p.keysDateActual ? (
            <div className="fire-field">
              <div className="fire-field-top">
                <span>Key collection</span>
                <b>{formatMonthLabel(p.keysDateActual.slice(0, 7))}</b>
              </div>
              <div className="fire-field-hint">An actual date is set in the BTO planner.</div>
            </div>
          ) : (
            <RangeField
              label="Years from application to keys"
              kind="number"
              value={p.yrsToKeys}
              min={2}
              max={7}
              step={0.25}
              onChange={(v) => set({ yrsToKeys: v })}
              hint={`Keys ~${formatMonthLabel(addMonthsYm(p.applicationYm, Math.round(p.yrsToKeys * 12)))}`}
            />
          )}
          <RangeField
            label="Your monthly income (BTO plan)"
            kind="money"
            value={p.tSal}
            min={0}
            max={Math.max(20_000, p.tSal)}
            step={100}
            onChange={(v) => set({ tSal: Math.max(0, Math.round(v)) })}
          />
          <RangeField
            label="Partner’s monthly income"
            kind="money"
            value={p.pSal}
            min={0}
            max={Math.max(20_000, p.pSal)}
            step={100}
            onChange={(v) => set({ pSal: Math.max(0, Math.round(v)) })}
            hint="Household income sets the EHG and, with salary-based OA growth, the CPF the plan expects."
          />
        </div>
      </div>
      {bto.draft ? (
        <div className="fire-actions">
          <button type="button" className="btn sm" onClick={() => void bto.saveDraft()} disabled={bto.saving}>
            {bto.saving ? "Saving…" : "Save to BTO plan"}
          </button>
          <button type="button" className="btn ghost sm" onClick={bto.discardDraft} disabled={bto.saving}>
            Discard what-if
          </button>
        </div>
      ) : null}
    </div>
  );
}

function PurchaseChart({ h }: { h: FireHousing }) {
  const hh = h.household;
  const total = h.price + hh.bsd + hh.legalFee;
  const paid = Math.max(0, total - (hh.loan + hh.grants + hh.cpfTotal + hh.cashTotal));
  const yourLoan = h.share * hh.loan;
  const yourGrant = h.share * hh.grants;
  const yourPaid = Math.max(0, h.share * total - (yourLoan + yourGrant + h.you.cpfUpfront + h.you.cashUpfront));
  const data: ChartData<"bar"> = {
    labels: ["Household", "Your share"],
    datasets: [
      { label: "Housing loan", data: [hh.loan, yourLoan], backgroundColor: FIRE_COLORS.moss },
      { label: "Grants", data: [hh.grants, yourGrant], backgroundColor: FIRE_COLORS.gold },
      { label: "CPF OA", data: [hh.cpfTotal, h.you.cpfUpfront], backgroundColor: FIRE_COLORS.sky },
      { label: "Cash", data: [hh.cashTotal, h.you.cashUpfront], backgroundColor: FIRE_COLORS.rust },
      ...(paid > 1 ? [{ label: "Already paid", data: [paid, yourPaid], backgroundColor: FIRE_COLORS.muted }] : []),
    ],
  };
  const options = {
    ...moneyChartOptions({ stacked: true }),
    indexAxis: "y" as const,
  } as ChartOptions<"bar">;
  options.scales = {
    x: { stacked: true, beginAtZero: true, grid: { color: FIRE_COLORS.grid }, ticks: { callback: (v) => money(Number(v)) } },
    y: { stacked: true, grid: { display: false } },
  };
  return (
    <ChartBox
      type="bar"
      data={data as ChartData}
      options={options}
      height={180}
      ariaLabel={`Stacked bar: loan ${money(hh.loan)}, grants ${money(hh.grants)}, CPF ${money(hh.cpfTotal)}, cash ${money(hh.cashTotal)}`}
    />
  );
}

function PurchaseList({ h }: { h: FireHousing }) {
  const hh = h.household;
  return (
    <div className="fire-kv">
      <div><span>Downpayment (25% of price{hh.downpayment > h.price * 0.25 + 1 ? " + loan top-up" : ""})</span><b>{moneyFull(hh.downpayment)}</b></div>
      <div><span>Housing grants (CPF OA, against the downpayment)</span><b>{moneyFull(hh.grants)}</b></div>
      <div><span>Buyer’s stamp duty</span><b>{moneyFull(hh.bsd)}</b></div>
      <div><span>Legal fee</span><b>{moneyFull(hh.legalFee)}</b></div>
      <div><span>Option fee (cash, offset against the downpayment)</span><b>{moneyFull(hh.optionFee)}</b></div>
      <div><span>Total loan interest over {h.tenure} years</span><b>{moneyFull(hh.totalInterest)}</b></div>
    </div>
  );
}

function cashflowFigures(ctx: FireCtx, h: FireHousing) {
  const s = ctx.snapshot;
  const salary = s.monthlySalary.value;
  const employeeCpf = cpfEmp(salary, Math.floor(ctx.result.ageNow));
  const takeHome = salary - employeeCpf;
  const expenses = s.monthlySpending.value;
  const investBefore = s.monthlyContribution.value;
  const investAfter = investAfterKeys(ctx, h);
  const housingCashAfter = h.you.mortgageCash + h.you.homeCosts - h.you.rentSaved;
  return {
    salary,
    employeeCpf,
    takeHome,
    expenses,
    investBefore,
    investAfter,
    housingCashAfter,
    spareBefore: takeHome - expenses - investBefore,
    spareAfter: takeHome - expenses - housingCashAfter - investAfter,
  };
}

function CashflowChart({ ctx, h }: { ctx: FireCtx; h: FireHousing }) {
  const f = cashflowFigures(ctx, h);
  const data: ChartData<"bar"> = {
    labels: ["Before keys", "After keys"],
    datasets: [
      { label: "Invested", data: [f.investBefore, Math.max(0, f.investAfter)], backgroundColor: FIRE_COLORS.moss, stack: "cash" },
      { label: "Mortgage from cash", data: [0, h.you.mortgageCash], backgroundColor: FIRE_COLORS.rust, stack: "cash" },
      { label: "Home costs less rent saved", data: [0, Math.max(0, h.you.homeCosts - h.you.rentSaved)], backgroundColor: FIRE_COLORS.gold, stack: "cash" },
      { label: "Mortgage from CPF OA (not cash)", data: [0, h.you.mortgageFromOa], backgroundColor: FIRE_COLORS.sky, stack: "cpf" },
    ],
  };
  return (
    <ChartBox
      type="bar"
      data={data as ChartData}
      options={moneyChartOptions({ stacked: true })}
      height={220}
      ariaLabel={`Monthly investing ${money(f.investBefore)} before keys and ${money(f.investAfter)} after`}
    />
  );
}

function CashflowTable({ ctx, h }: { ctx: FireCtx; h: FireHousing }) {
  const f = cashflowFigures(ctx, h);
  const row = (label: ReactNode, before: number | null, after: number | null, cls = "") => (
    <tr className={cls}>
      <th scope="row">{label}</th>
      <td className="num">{before == null ? "—" : moneyFull(before)}</td>
      <td className="num">{after == null ? "—" : moneyFull(after)}</td>
    </tr>
  );
  return (
    <div className="fire-table-wrap">
      <table className="fire-table">
        <thead>
          <tr>
            <th scope="col">A month</th>
            <th scope="col" className="num">Before keys</th>
            <th scope="col" className="num">After keys</th>
          </tr>
        </thead>
        <tbody>
          {row("Household income (BTO plan)", h.household.income, h.household.income)}
          {row("Your gross salary", f.salary, f.salary)}
          {row("Your CPF (employee share)", -f.employeeCpf, -f.employeeCpf)}
          {row("Your CPF OA contribution (into CPF)", h.you.oaContribution, h.you.oaContribution)}
          {row("Household instalment", null, h.household.mortgage)}
          {row("· from CPF OA (household)", null, h.household.mortgageFromOa)}
          {row(<span>&nbsp;&nbsp;yours, from OA — not a cash cost</span>, null, h.you.mortgageFromOa)}
          {row("· from cash (yours)", null, -h.you.mortgageCash)}
          {row("Home costs less rent saved (yours)", null, -(h.you.homeCosts - h.you.rentSaved))}
          {row("Your spending (records)", -f.expenses, -f.expenses)}
          {row("Monthly investing (used by FIRE)", f.investBefore, f.investAfter, "fire-row-strong")}
          {row("Left over after all of that", f.spareBefore, f.spareAfter)}
        </tbody>
      </table>
      <p className="card-sub">
        The FIRE projection invests {money(f.investAfter)} a month after the keys
        {h.schedule.investOverride ? " (your own figure)" : ": your current investing less the cash part of the instalment and home costs"}.
        OA paid to the instalment comes out of CPF, not out of cash, so it isn’t subtracted twice.
        {f.spareAfter < 0 ? <b className="neg"> After the keys, spending, housing and investing exceed take-home pay — lower investing after keys in the settings below.</b> : null}
      </p>
    </div>
  );
}

function TimelineColumns({ ctx, h, monthLabel }: { ctx: FireCtx; h: FireHousing; monthLabel: (m: number) => string }) {
  const before = h.events.filter((e) => e.key === "booking" || e.key === "afl");
  const atKeys = h.events.filter((e) => e.key === "keys" || e.key === "renovation");
  const ev = (e: FireHousing["events"][number]) => (
    <li key={e.key}>
      <b>{e.label}</b>
      <small>
        {e.done ? "Done" : monthLabel(e.month)}
        {!e.done && (e.cash > 0 || e.cpf > 0)
          ? ` · you: ${e.cash > 0 ? `${money(e.cash)} cash` : ""}${e.cash > 0 && e.cpf > 0 ? " + " : ""}${e.cpf > 0 ? `${money(e.cpf)} OA` : ""}`
          : ""}
        {!e.done && e.grant > 0 ? ` · ${money(e.grant)} grant` : ""}
      </small>
    </li>
  );
  const loanEnd = h.months.lastInstalment;
  return (
    <div className="dash-grid">
      <div className="span-4">
        <h4 className="fire-mini-head">Before key collection</h4>
        <ul className="fire-phases">
          {before.map(ev)}
          <li>
            <b>Investing continues</b>
            <small>{money(ctx.snapshot.monthlyContribution.value)} a month · your OA grows {money(h.you.oaContribution)} a month</small>
          </li>
        </ul>
      </div>
      <div className="span-4">
        <h4 className="fire-mini-head">At key collection · {h.keysCollected ? "done" : monthLabel(h.months.keys)}</h4>
        <ul className="fire-phases">
          {atKeys.map(ev)}
          <li>
            <b>Loan starts</b>
            <small>{money(h.household.loan)} · your OA after paying: {money(Math.max(0, h.you.oaAfterKeys))}</small>
          </li>
        </ul>
      </div>
      <div className="span-4">
        <h4 className="fire-mini-head">After key collection</h4>
        <ul className="fire-phases">
          <li>
            <b>Instalments {money(h.household.mortgage)} a month</b>
            <small>yours: {money(h.you.mortgageFromOa)} OA + {money(h.you.mortgageCash)} cash</small>
          </li>
          <li>
            <b>Investing {money(investAfterKeys(ctx, h))} a month</b>
            <small>while you work; after retirement the instalments come from OA, then the portfolio</small>
          </li>
          <li>
            <b>Minimum occupation period ends</b>
            <small>
              {h.mop.ended
                ? `Ended ${formatMonthLabel(h.mop.endYmd.slice(0, 7))}`
                : `${formatMonthLabel(h.mop.endYmd.slice(0, 7))} · age ${ageLabel(Math.round(h.mop.endAge * 10) / 10)} · ${h.mop.years} years after keys; no sale before this`}
            </small>
          </li>
          <li>
            <b>Loan paid off</b>
            <small>
              {monthLabel(loanEnd)} · age {ageLabel(Math.round((ctx.result.ageNow + loanEnd / 12) * 10) / 10)}
            </small>
          </li>
        </ul>
      </div>
    </div>
  );
}

function PriceScenarios({ ctx, rows, prices }: { ctx: FireCtx; rows: BtoPriceScenario[]; prices: number[] }) {
  const { plan, update } = ctx;
  const [edit, setEdit] = useState<number[] | null>(null);
  const shown = edit ?? prices;
  const setPrice = (i: number, v: number) => {
    const next = shown.slice();
    next[i] = Math.max(0, Math.round(v));
    setEdit(next);
    if (next.every((x) => x > 0)) update((p) => ({ ...p, housing: { ...p.housing, scenarioPrices: next } }));
  };
  const withAge = rows.filter((x) => x.fireAge != null);
  const ages = withAge.map((x) => x.fireAge!);
  const minA = ages.length ? Math.floor(Math.min(...ages)) - 2 : 30;
  const maxA = ages.length ? Math.ceil(Math.max(...ages)) + 2 : 70;
  const label = (x: BtoPriceScenario) => (x.price == null ? "No flat" : money(x.price));
  const data: ChartData<"line"> = {
    labels: rows.map(label),
    datasets: [
      {
        label: "Estimated FIRE age",
        data: rows.map((x) => x.fireAge),
        showLine: false,
        pointRadius: rows.map((x) => (x.isCurrent ? 9 : 6)),
        pointHoverRadius: 10,
        pointBackgroundColor: rows.map((x) => (x.price == null ? FIRE_COLORS.muted : x.isCurrent ? FIRE_COLORS.moss : FIRE_COLORS.sky)),
        borderColor: FIRE_COLORS.ink,
      },
    ],
  };
  const options: ChartOptions<"line"> = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: { display: false },
      tooltip: { callbacks: { label: (c) => `FIRE age ${ageLabel(Number(c.raw))}` } },
    },
    scales: {
      x: { grid: { display: false } },
      y: {
        min: minA,
        max: maxA,
        title: { display: true, text: "FIRE age", color: FIRE_COLORS.muted },
        grid: { color: FIRE_COLORS.grid },
        ticks: { stepSize: 1 },
      },
    },
  };
  const cell = (v: number | null, fmt: (n: number) => string = money) => (v == null ? "—" : fmt(v));
  return (
    <>
      <div className="fire-inline-fields">
        {shown.map((v, i) => (
          <label key={i} className="fire-field-box fire-field-box--sm">
            <span>Price {i + 1} $</span>
            <DecimalInput value={v} min={0} step={1} onChange={(n) => setPrice(i, n)} aria-label={`Scenario price ${i + 1}`} />
          </label>
        ))}
        {plan.housing.scenarioPrices.length > 0 ? (
          <button
            type="button"
            className="fire-link"
            onClick={() => {
              setEdit(null);
              update((p) => ({ ...p, housing: { ...p.housing, scenarioPrices: [] } }));
            }}
          >
            Reset to around my plan
          </button>
        ) : null}
      </div>
      <ChartBox
        type="line"
        data={data as ChartData}
        options={options}
        height={220}
        ariaLabel={`FIRE age by flat price: ${rows.map((x) => `${label(x)} age ${ageLabel(x.fireAge)}`).join(", ")}`}
      />
      <div className="fire-table-wrap">
        <table className="fire-table">
          <thead>
            <tr>
              <th scope="col">Flat price</th>
              {rows.map((x) => (
                <th key={x.key} scope="col" className="num">
                  {label(x)}
                  {x.isCurrent ? <span className="fire-tag fire-tag--on">Plan</span> : null}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {(
              [
                ["Downpayment", (x) => cell(x.price == null ? null : x.downpayment)],
                ["Total cash needed (household)", (x) => cell(x.price == null ? null : x.cashRequired)],
                ["Total CPF OA needed (household)", (x) => cell(x.price == null ? null : x.cpfRequired)],
                ["Your cash / OA still to pay", (x) => (x.price == null ? "—" : `${money(x.yourCash)} / ${money(x.yourCpf)}`)],
                ["Monthly instalment", (x) => cell(x.price == null ? null : x.mortgage)],
                ["Total loan interest", (x) => cell(x.price == null ? null : x.totalInterest)],
                ["Your OA after key collection", (x) => cell(x.price == null ? null : Math.max(0, x.yourOaAfterKeys))],
                ["Your monthly investing after keys", (x) => cell(x.monthlyInvestAfterKeys)],
                [`Accessible FIRE assets at ${plan.retirementAge}`, (x) => cell(x.accessibleAtRetirement)],
                ["FIRE target progress at retirement", (x) => cell(x.progressAtRetirement, (n) => pct(n))],
                ["Estimated FIRE age", (x) => <b>{ageLabel(x.fireAge == null ? null : Math.ceil(x.fireAge))}</b>],
              ] as [string, (x: BtoPriceScenario) => ReactNode][]
            ).map(([name, f]) => (
              <tr key={name}>
                <th scope="row">{name}</th>
                {rows.map((x) => (
                  <td key={x.key} className="num">{f(x)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="card-sub">
        Illustrations, not commitments. Each column re-runs the BTO planner at that price (grants, loan cap, CPF/cash
        split) and the full FIRE projection with every other assumption unchanged.
        {rows.some((x) => x.preRetirementShortfall > 0) ? " Some prices need more cash than you’d have when the bills fall due." : ""}
      </p>
    </>
  );
}

function CpfTreatment({ ctx, h, noFlat }: { ctx: FireCtx; h: FireHousing; noFlat: FireResult }) {
  const r = ctx.result;
  const at55 = r.housing?.cpfHousing.find((row) => row.age >= 55);
  const ra = (x: FireResult) => x.cpf.raAt55;
  const loanMonths = Math.max(0, h.months.lastInstalment - h.months.firstInstalment + 1);
  return (
    <>
      <div className="fire-table-wrap">
        <table className="fire-table">
          <tbody>
            <tr><th scope="row">1. Your OA today</th><td className="num">{moneyFull(ctx.snapshot.restricted.cpfOa)}</td></tr>
            <tr><th scope="row">2. OA for the downpayments still ahead</th><td className="num">{moneyFull(h.you.cpfUpfront)}</td></tr>
            <tr>
              <th scope="row">3. OA for instalments</th>
              <td className="num">{moneyFull(h.you.mortgageFromOa)}/mo · {money(h.you.mortgageFromOa * loanMonths)} over the loan</td>
            </tr>
            <tr><th scope="row">4. Your OA contributions now</th><td className="num">{moneyFull(h.you.oaContribution)}/mo (stop when you retire)</td></tr>
            <tr><th scope="row">5. Your OA right after key collection</th><td className="num">{moneyFull(Math.max(0, h.you.oaAfterKeys))}</td></tr>
            <tr>
              <th scope="row">CPF used for the flat by 55 (+ accrued interest)</th>
              <td className="num">{at55 ? `${money(at55.principal)} + ${money(at55.accrued)}` : "—"}</td>
            </tr>
            <tr><th scope="row">Retirement Account at 55 · with / without the flat</th><td className="num">{money(ra(r))} / {money(ra(noFlat))}</td></tr>
            <tr><th scope="row">Withdrawable at 55 · with / without</th><td className="num">{money(r.cpf.withdrawalAt55)} / {money(noFlat.cpf.withdrawalAt55)}</td></tr>
            <tr><th scope="row">CPF LIFE from {ctx.plan.cpf.lifeStartAge} · with / without</th><td className="num">{money(r.cpfLifeMonthly)} / {money(noFlat.cpfLifeMonthly)} a month</td></tr>
          </tbody>
        </table>
      </div>
      <p className="card-sub">
        CPF OA is never counted as accessible FIRE capital, and OA paid to the flat leaves your CPF balances: it shows up
        in property equity instead, so it isn’t counted twice. If the flat is sold, the CPF used is refunded to your OA
        with {pctFlex(CPF_HOUSING_ACCRUED_RATE)} accrued interest.
      </p>
    </>
  );
}

function Allocation({ ctx, h }: { ctx: FireCtx; h: FireHousing }) {
  const s = ctx.snapshot;
  const equityNow = ctx.result.housing?.equityNow ?? 0;
  const loanNow = ctx.result.housing?.loanNow ?? 0;
  const parts = [
    { label: "Liquid cash", value: s.accessible.cash, color: FIRE_COLORS.gold },
    { label: "Investments", value: s.accessible.holdings + s.accessible.funds + s.accessible.ilpUnlocked + s.restricted.ilpLocked, color: FIRE_COLORS.moss },
    { label: "CPF", value: s.restricted.cpfOa + s.restricted.cpfSa + s.restricted.cpfMa, color: FIRE_COLORS.sky },
    { label: h.keysCollected ? "Property equity" : "Paid towards the flat", value: equityNow, color: FIRE_COLORS.rust },
  ];
  const total = parts.reduce((t, x) => t + Math.max(0, x.value), 0);
  const liabilities = s.accessible.liabilities + loanNow;
  return (
    <>
      <div className="alloc-bar" role="img" aria-label={parts.map((x) => `${x.label} ${money(x.value)}`).join(", ")}>
        {total > 0 ? parts.map((x) => <i key={x.label} style={{ width: `${(Math.max(0, x.value) / total) * 100}%`, background: x.color }} />) : null}
      </div>
      <div className="fire-split-legend">
        {parts.map((x) => (
          <span key={x.label}>
            <i style={{ background: x.color }} />
            {x.label} {money(x.value)}
          </span>
        ))}
      </div>
      <div className="fire-kv">
        <div><span>Outstanding loans and debts</span><b className={liabilities > 0 ? "neg" : ""}>{money(-liabilities)}</b></div>
        <div><span>Net worth incl. your flat</span><b>{money(s.netWorth + equityNow)}</b></div>
        <div><span>Accessible FIRE assets (flat excluded)</span><b>{money(s.accessible.total)}</b></div>
        {!h.keysCollected ? <div><span>Housing loan from key collection (your share)</span><b>{money(h.share * h.household.loan)}</b></div> : null}
      </div>
    </>
  );
}

function PropertyTable({ ctx, h }: { ctx: FireCtx; h: FireHousing }) {
  const r = ctx.result;
  const cols = [
    { label: "At keys", m: h.keysCollected ? 0 : h.months.keys + 1 },
    { label: `At ${ctx.plan.retirementAge}`, m: Math.round((ctx.plan.retirementAge - r.ageNow) * 12) },
    { label: "At 65", m: Math.round((65 - r.ageNow) * 12) },
  ].filter((c, i, arr) => c.m >= 0 && arr.findIndex((x) => x.m === c.m) === i);
  const sched = h.schedule;
  const fig = (m: number) => {
    const i = Math.min(sched.value.length - 1, Math.max(0, m));
    const sold = r.housing?.sale != null && h.sale != null && i >= h.sale.month;
    const value = sold ? 0 : (sched.value[i] ?? 0);
    const loan = sold ? 0 : (sched.loan[i] ?? 0);
    const ledger = r.housing?.cpfHousingMonthly;
    const inLedger = ledger != null && i < ledger.principal.length;
    const principal = sold ? 0 : inLedger ? ledger.principal[i]! : null;
    const accrued = sold ? 0 : inLedger ? ledger.accrued[i]! : null;
    const equity = value - loan;
    return {
      value,
      loan,
      equity,
      principal,
      accrued,
      net: principal == null || accrued == null ? null : Math.max(0, equity - Math.min(equity, principal + accrued)),
    };
  };
  const rowsData = cols.map((c) => ({ ...c, f: fig(c.m) }));
  const line = (name: string, pick: (f: ReturnType<typeof fig>) => number | null, neg = false) => (
    <tr>
      <th scope="row">{name}</th>
      {rowsData.map((c) => {
        const v = pick(c.f);
        return (
          <td key={c.label} className="num">
            {v == null ? "—" : moneyFull(neg ? -v : v)}
          </td>
        );
      })}
    </tr>
  );
  return (
    <div className="fire-table-wrap">
      <table className="fire-table">
        <thead>
          <tr>
            <th scope="col">Your share (future $)</th>
            {rowsData.map((c) => (
              <th key={c.label} scope="col" className="num">{c.label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {line(`Estimated value (${pctFlex(ctx.plan.housing.appreciation)}/yr)`, (f) => f.value)}
          {line("Outstanding housing loan", (f) => f.loan, true)}
          {line("Property equity", (f) => f.equity)}
          {line("CPF principal used", (f) => f.principal)}
          {line("Accrued CPF interest", (f) => f.accrued)}
          {line("Net equity after the CPF refund", (f) => f.net)}
        </tbody>
      </table>
      <p className="card-sub">CPF figures are projected to age 70. Net equity is what a sale would leave in cash after the loan and the CPF refund.</p>
    </div>
  );
}

function WealthChart({ ctx, h }: { ctx: FireCtx; h: FireHousing }) {
  const r = ctx.result;
  const plan = ctx.plan;
  const chart = useMemo(() => {
    const pts = (r.housing?.wealth ?? []).filter((w) => w.age <= Math.min(plan.planningAge, 90));
    const ages = pts.map((w) => w.age);
    const data: ChartData<"bar" | "line"> = {
      labels: ages.map((a) => String(Math.floor(a))),
      datasets: [
        { type: "bar", label: "Accessible portfolio", data: pts.map((w) => w.portfolio), backgroundColor: FIRE_COLORS.moss, stack: "w", order: 2 },
        { type: "bar", label: "CPF", data: pts.map((w) => w.cpf), backgroundColor: FIRE_COLORS.gold, stack: "w", order: 2 },
        { type: "bar", label: "Property equity", data: pts.map((w) => w.propertyEquity), backgroundColor: FIRE_COLORS.sky, stack: "w", order: 2 },
        {
          type: "line",
          label: "Outstanding housing loan",
          data: pts.map((w) => w.loan),
          borderColor: FIRE_COLORS.rust,
          borderDash: [5, 4],
          borderWidth: 1.5,
          pointRadius: 0,
          fill: false,
          order: 1,
        },
        {
          type: "line",
          label: "Net worth",
          data: pts.map((w) => w.netWorth),
          borderColor: FIRE_COLORS.ink,
          borderWidth: 2,
          pointRadius: 0,
          fill: false,
          order: 0,
        },
      ],
    };
    const markers = [
      { index: indexForAge(ages, r.ageNow + h.months.keys / 12), label: "Keys", color: FIRE_COLORS.sky },
      { index: indexForAge(ages, plan.retirementAge), label: `Retire ${plan.retirementAge}`, color: FIRE_COLORS.moss },
      { index: indexForAge(ages, r.ageNow + h.months.lastInstalment / 12), label: "Loan paid", color: FIRE_COLORS.rust },
      ...(r.housing?.sale ? [{ index: indexForAge(ages, r.housing.sale.age), label: "Sell", color: FIRE_COLORS.gold }] : []),
    ];
    return { data, markers };
  }, [r, plan.planningAge, plan.retirementAge, h]);
  return (
    <>
      <ChartBox
        type="bar"
        data={chart.data as ChartData}
        options={moneyChartOptions({ stacked: true, tooltipTitle: (l) => `Age ${l}` })}
        plugins={[markerPlugin(chart.markers)]}
        tall
        ariaLabel="Stacked bars of accessible portfolio, CPF and property equity by age, with net worth and the outstanding housing loan as lines"
      />
      <p className="card-sub">
        CPF stops at 70: after that the Retirement Account is paid out as CPF LIFE income, which the portfolio line
        already includes. Property equity assumes {pctFlex(plan.housing.appreciation)} a year
        {r.housing?.sale ? `, and the flat is sold at ${ageLabel(r.housing.sale.age)}` : ""}.
      </p>
    </>
  );
}

function SettingsCard({ ctx }: { ctx: FireCtx }) {
  const { plan, update, bto } = ctx;
  const hs = plan.housing;
  const set = (patch: Partial<FireHousingSettings>) => update((p) => ({ ...p, housing: { ...p.housing, ...patch } }));
  const auto = bto.plan ? autoHousingShare(bto.plan) : 1;
  const mop = bto.housing?.mop ?? null;
  const st = bto.housing?.saleStatus ?? null;
  const mopHint = mop
    ? mop.ended
      ? `The ${mop.years}-year minimum occupation period ended ${formatMonthLabel(mop.endYmd.slice(0, 7))}.`
      : `Not before the ${mop.years}-year minimum occupation period ends: ${formatMonthLabel(mop.endYmd.slice(0, 7))}, age ${ageLabel(Math.round(mop.endAge * 10) / 10)}.`
    : "After the minimum occupation period.";
  const saleNote =
    st?.reason === "after-mop" && st.age != null ? (
      <b>Modelled at {ageLabel(st.age)}, when the minimum occupation period ends.</b>
    ) : st?.reason === "mop-too-late" ? (
      <b className="neg">
        Not modelled: the minimum occupation period ends after {MONETISE_AGE_RANGE.max}, the last age the CPF projection
        covers.
      </b>
    ) : null;
  return (
    <div className="card fire-controls">
      <div className="card-head">
        <div className="card-head-text">
          <h3>Housing in your FIRE plan</h3>
          <div className="card-sub">Things the BTO planner doesn’t model. Saved with your FIRE plan.</div>
        </div>
      </div>
      <label className="fire-check fire-check--row">
        <input type="checkbox" checked={hs.includeBto} onChange={(e) => set({ includeBto: e.target.checked })} />
        <span>Include my BTO plan in the FIRE projections</span>
      </label>
      <div className="fire-two">
        <div>
          <RangeField
            label="Your share of the flat"
            kind="pct"
            value={Math.round((hs.share ?? auto) * 1000) / 1000}
            min={0}
            max={1}
            step={0.05}
            onChange={(v) => set({ share: v })}
            hint={
              hs.share == null ? (
                `Your share of household income (${pct(auto)}). Applies to cash payments, the cash part of the instalment and equity.`
              ) : (
                <>
                  Entered ·{" "}
                  <button type="button" className="fire-link" onClick={() => set({ share: null })}>
                    Use income share ({pct(auto)})
                  </button>
                </>
              )
            }
          />
          <RangeField
            label="Instalment paid from CPF OA"
            kind="pct"
            value={hs.mortgageFromOa}
            min={0}
            max={1}
            step={0.05}
            onChange={(v) => set({ mortgageFromOa: v })}
            hint="Of what your OA inflow can cover. 100% is the BTO planner’s CPF-first rule; less keeps more in OA and costs cash."
          />
          <RangeField label="Renovation & furnishing (household)" kind="money" value={hs.renovation} min={0} max={200_000} step={1_000} onChange={(v) => set({ renovation: v })} hint="Paid in cash at key collection, today’s dollars." />
          <RangeField label="Rent you stop paying at keys (yours)" kind="money" value={hs.rentSaved} min={0} max={5_000} step={50} onChange={(v) => set({ rentSaved: v })} hint="If your recorded spending includes rent." />
          <RangeField label="New monthly home costs (yours)" kind="money" value={hs.homeCosts} min={0} max={2_000} step={10} onChange={(v) => set({ homeCosts: v })} hint="S&CC, property tax, utilities — from key collection." />
        </div>
        <div>
          <label className="fire-check fire-check--row">
            <input
              type="checkbox"
              checked={hs.investAfterKeys != null}
              onChange={(e) => set({ investAfterKeys: e.target.checked ? Math.round(ctx.snapshot.monthlyContribution.value) : null })}
            />
            <span>Use my own monthly investing figure after key collection</span>
          </label>
          {hs.investAfterKeys != null ? (
            <RangeField label="Monthly investing after keys" kind="money" value={hs.investAfterKeys} min={0} max={10_000} step={50} onChange={(v) => set({ investAfterKeys: v })} hint="Replaces before-keys investing less housing costs while you work." />
          ) : null}
          <RangeField label="Property value change a year" kind="pct" value={hs.appreciation} min={-0.02} max={0.05} step={0.0025} onChange={(v) => set({ appreciation: v })} hint="0% by default — no appreciation is assumed." />
          <label className="fire-check fire-check--row">
            <input type="checkbox" checked={hs.monetise} onChange={(e) => set({ monetise: e.target.checked })} />
            <span>I plan to sell or downgrade and use the equity for retirement</span>
          </label>
          {hs.monetise ? (
            <>
              <RangeField label="Sell or downgrade at" kind="age" value={hs.monetiseAge} min={MONETISE_AGE_RANGE.min} max={MONETISE_AGE_RANGE.max} step={1} onChange={(v) => set({ monetiseAge: Math.round(v) })} hint={<>{mopHint}{saleNote ? <> {saleNote}</> : null}</>} />
              <RangeField label="Share of net proceeds released" kind="pct" value={hs.releaseShare} min={0} max={1} step={0.05} onChange={(v) => set({ releaseShare: v })} hint="100% = sell and rent; less = the rest buys a smaller home." />
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}
