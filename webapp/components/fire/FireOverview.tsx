"use client";

import Link from "next/link";
import { useMemo } from "react";
import type { ChartData } from "chart.js";
import { ChartBox } from "@/components/ChartBox";
import { CardHeader } from "@/components/ui/CardHeader";
import { Skeleton } from "@/components/ui/States";
import { cpfBalancesEditHref } from "@/lib/app/cpf-links";
import { formatMonthLabel } from "@/lib/finance/helpers";
import { realExpensesAt } from "@/lib/fire/expenses";
import { FIRE_GROUP_LABEL } from "@/lib/fire/plan";
import type { FireCtx } from "./FirePage";
import {
  FIRE_COLORS,
  SourceTag,
  TargetMeter,
  ageLabel,
  indexForAge,
  markerPlugin,
  money,
  moneyChartOptions,
  pct,
} from "./shared";

export function FireOverview({ ctx, loading }: { ctx: FireCtx; loading: boolean }) {
  const { result: r, snapshot: s, plan, go } = ctx;
  const year = Number(new Date().getFullYear());
  const fireAge = r.cpfAwareFireAge ?? r.classicFireAge;
  const yearsLeft = fireAge == null ? null : Math.max(0, fireAge - r.ageNow);
  const accessible = Math.max(0, s.accessible.total);
  const n = r.numbers;
  const noExpenses = r.missing.includes("expenses");

  const meterMax = Math.max(n.fat ?? 0, accessible) * 1.04 || 1;
  const ticks = [
    n.coast ? { at: n.coast, label: "Coast", sub: money(n.coast) } : null,
    n.lean ? { at: n.lean, label: "Lean", sub: money(n.lean) } : null,
    n.regular ? { at: n.regular, label: "Regular", sub: money(n.regular) } : null,
    n.fat ? { at: n.fat, label: "Fat", sub: money(n.fat) } : null,
  ].filter((t): t is { at: number; label: string; sub: string } => t != null);

  const chart = useMemo(() => {
    const years = r.sim.years.filter((y) => y.age <= Math.min(plan.planningAge, 90));
    const ages = [r.ageNow, ...years.map((y) => y.age)];
    const labels = ages.map((a) => String(Math.floor(a)));
    const portfolio = [Math.max(0, s.accessible.total), ...years.map((y) => y.portfolioReal)];
    const target = ages.map((a) => {
      const e = realExpensesAt(r.simInput.expenses, a - r.ageNow, plan.inflation, plan.healthcareInflation);
      return plan.withdrawalRate > 0 ? e / plan.withdrawalRate : 0;
    });
    const data: ChartData<"line"> = {
      labels,
      datasets: [
        {
          label: "Accessible portfolio (today’s $)",
          data: portfolio,
          borderColor: FIRE_COLORS.moss,
          backgroundColor: FIRE_COLORS.mossFill,
          fill: true,
          borderWidth: 2,
          pointRadius: 0,
          pointHoverRadius: 4,
          tension: 0.25,
        },
        {
          label: "FIRE number",
          data: target,
          borderColor: FIRE_COLORS.ink,
          borderDash: [6, 5],
          borderWidth: 1.5,
          pointRadius: 0,
          fill: false,
          tension: 0.2,
        },
      ],
    };
    const markers = [
      { index: indexForAge(ages, plan.retirementAge), label: `Retire ${plan.retirementAge}`, color: FIRE_COLORS.moss },
      { index: indexForAge(ages, plan.cpf.lifeStartAge), label: `CPF LIFE ${plan.cpf.lifeStartAge}`, color: FIRE_COLORS.gold },
    ];
    return { data, markers };
  }, [r, s.accessible.total, plan]);

  const restricted = s.restricted;
  const accessibleRows = [
    { label: "Stocks & ETFs", value: s.accessible.holdings },
    { label: "Investment funds", value: s.accessible.funds },
    { label: "ILP (lock-in ended)", value: s.accessible.ilpUnlocked },
    { label: "Cash above emergency reserve", value: s.accessible.cashAboveReserve },
    { label: "Less: debts", value: -s.accessible.liabilities },
  ].filter((x) => x.value !== 0);
  const restrictedRows = [
    { label: "CPF Ordinary Account", value: restricted.cpfOa },
    { label: "CPF Special Account", value: restricted.cpfSa },
    { label: "CPF MediSave", value: restricted.cpfMa },
    { label: "SRS", value: restricted.srs },
    { label: "ILP (still locked in)", value: restricted.ilpLocked },
  ].filter((x) => x.value > 0);

  const target = r.expenses[plan.targetTier];
  const topGroups = useMemo(() => {
    return Object.entries(
      ctx.lines.reduce<Record<string, number>>((acc, l) => {
        if (!l.endsAtRetirement) acc[l.group] = (acc[l.group] ?? 0) + l.retirementMonthly;
        return acc;
      }, {})
    )
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3);
  }, [ctx.lines]);

  return (
    <>
      <div className="card hero fire-hero">
        <div>
          <div className="hero-label">FIRE progress</div>
          <div className="hero-value">{r.progress == null ? "—" : pct(r.progress)}</div>
          <div className="hero-meta">
            {r.progress == null ? (
              <span>Add your retirement spending to set a FIRE number.</span>
            ) : (
              <span>
                {money(accessible)} accessible of a {money(n.target)} FIRE number
              </span>
            )}
          </div>
          {ticks.length > 0 ? (
            <TargetMeter
              value={accessible}
              max={meterMax}
              ticks={ticks}
              label={`Accessible assets ${money(accessible)} against Coast, Lean, Regular and Fat FIRE targets`}
            />
          ) : null}
        </div>
        <div className="hero-metrics">
          <button type="button" className="metric fire-metric-btn" onClick={() => go("bridge")}>
            <div className="metric-label">Estimated FIRE age</div>
            <div className="metric-value">{ageLabel(fireAge == null ? null : Math.ceil(fireAge))}</div>
            <div className="metric-foot">
              {noExpenses
                ? "Needs your retirement spending"
                : r.cpfAwareFireAge != null
                ? `Counts CPF LIFE & SRS · classic ${ageLabel(r.classicFireAge)}`
                : r.classicFireAge != null
                  ? "Portfolio alone"
                  : "Not before 75 on this plan"}
            </div>
          </button>
          <div className="metric">
            <div className="metric-label">Years to FIRE</div>
            <div className="metric-value">{yearsLeft == null ? "—" : yearsLeft < 0.05 ? "Now" : Math.ceil(yearsLeft)}</div>
            <div className="metric-foot">
              {noExpenses ? "—" : yearsLeft == null ? "Try the Scenarios tab" : yearsLeft < 0.05 ? "You could retire today" : `Around ${year + Math.ceil(yearsLeft)}`}
            </div>
          </div>
          <button type="button" className="metric fire-metric-btn" onClick={() => go("calculator")}>
            <div className="metric-label">FIRE number</div>
            <div className="metric-value">{noExpenses ? "—" : money(n.target)}</div>
            <div className="metric-foot">
              {noExpenses ? "Set your retirement spending" : `${money(r.annualExpensesAtRetirement)}/yr at ${pct(plan.withdrawalRate, 1)}`}
            </div>
          </button>
        </div>
      </div>

      <div className="grid g3 fire-tiles">
        <Tile
          label="Net worth"
          value={money(s.netWorth + (r.housing?.equityNow ?? 0))}
          note={r.housing ? `Incl. CPF, SRS and ${money(r.housing.equityNow)} in your flat` : "Incl. CPF and SRS · no flat in the plan"}
          source={s.isSample ? "sample" : "actual"}
          loading={loading}
        />
        <Tile label="Total investable" value={money(s.investable)} note="Stocks, funds and ILPs" source={s.isSample ? "sample" : "actual"} loading={loading} />
        <Tile
          label="Accessible FIRE assets"
          value={money(s.accessible.total)}
          note={`After a ${plan.emergencyMonths}-month emergency reserve and debts`}
          source={s.isSample ? "sample" : "actual"}
          loading={loading}
          accent
        />
        <Tile
          label="Restricted retirement assets"
          value={money(restricted.total)}
          note="CPF, SRS and locked ILPs — not usable before 55+"
          source={s.cpf.source === "missing" && restricted.total === 0 ? "missing" : s.isSample ? "sample" : "actual"}
          loading={loading}
        />
        <Tile
          label="Savings rate"
          value={pct(s.savingsRate.value)}
          note={s.savingsRate.note ?? ""}
          source={s.savingsRate.source}
          loading={loading}
        />
        <Tile
          label="Monthly investing"
          value={money(s.monthlyContribution.value)}
          note={s.monthlyContribution.note ?? "Used for every projection"}
          source={s.monthlyContribution.source}
          loading={loading}
        />
      </div>

      <div className="dash-grid">
        <div className="card span-8">
          <CardHeader
            title="Projected wealth"
            subtitle="Accessible portfolio in today’s dollars against the FIRE number for each age"
            action={
              <button type="button" className="link-more fire-link-btn" onClick={() => go("investments")}>
                Details
              </button>
            }
          />
          {noExpenses && accessible <= 0 && s.monthlyContribution.value <= 0 ? (
            <div className="fire-chart-empty">
              Add your retirement spending, investments or monthly investing to see a projection.
            </div>
          ) : (
            <ChartBox
              type="line"
              data={chart.data as ChartData}
              options={moneyChartOptions({ tooltipTitle: (l) => `Age ${l}` })}
              plugins={[markerPlugin(chart.markers)]}
              ariaLabel="Line chart of the projected accessible portfolio by age against the FIRE number"
            />
          )}
          <p className="card-sub">
            Contributions stop at {plan.retirementAge}; after that the line shows what’s left after
            spending, with CPF’s 55 withdrawal, SRS and CPF LIFE income added in.
            {r.sim.depletedAtAge != null ? (
              <b className="neg"> On this plan the portfolio runs out at {ageLabel(r.sim.depletedAtAge)}.</b>
            ) : (
              ` It lasts past ${plan.planningAge}.`
            )}
          </p>
        </div>

        <div className="card span-4">
          <CardHeader title="Accessible vs restricted" subtitle="What you can spend before 55, and what you can’t" />
          <div className="alloc-bar" role="img" aria-label="Accessible versus restricted assets">
            {accessible + restricted.total > 0 ? (
              <>
                <i style={{ width: `${shareOf(accessible, restricted.total)}%`, background: FIRE_COLORS.moss }} />
                <i style={{ width: `${100 - shareOf(accessible, restricted.total)}%`, background: FIRE_COLORS.gold }} />
              </>
            ) : null}
          </div>
          <div className="fire-split-legend">
            <span><i style={{ background: FIRE_COLORS.moss }} />Accessible {money(accessible)}</span>
            <span><i style={{ background: FIRE_COLORS.gold }} />Restricted {money(restricted.total)}</span>
          </div>
          <h4 className="fire-mini-head">Accessible</h4>
          <div className="list">
            {accessibleRows.length === 0 ? <p className="card-sub">No investments or spare cash recorded.</p> : null}
            {accessibleRows.map((row) => (
              <div className="list-row fire-row" key={row.label}>
                <div className="list-row-main"><div className="list-row-title">{row.label}</div></div>
                <div className={`list-row-end list-row-amount ${row.value < 0 ? "neg" : ""}`}>{money(row.value)}</div>
              </div>
            ))}
          </div>
          <h4 className="fire-mini-head">Restricted</h4>
          <div className="list">
            {restrictedRows.length === 0 ? (
              <p className="card-sub">
                No CPF or SRS balances yet.{" "}
                <Link href={cpfBalancesEditHref("fire")} className="fire-link">Add CPF balances</Link>
                {" · "}
                <button type="button" className="fire-link" onClick={() => go("cpf")}>Add SRS</button>
              </p>
            ) : null}
            {restrictedRows.map((row) => (
              <div className="list-row fire-row" key={row.label}>
                <div className="list-row-main"><div className="list-row-title">{row.label}</div></div>
                <div className="list-row-end list-row-amount">{money(row.value)}</div>
              </div>
            ))}
          </div>
          <p className="card-sub" style={{ marginTop: 8 }}>
            {r.housing
              ? `Your flat (${money(r.housing.equityNow)} equity today) is in net worth but not here: a home you live in doesn’t pay for groceries.`
              : "Property equity isn’t counted: a home you live in doesn’t pay for groceries."}
          </p>
        </div>
      </div>

      <BtoImpactCard ctx={ctx} />

      <div className="card">
        <CardHeader title="Your FIRE timeline" subtitle="Milestones by age on the current plan" />
        <Timeline ctx={ctx} />
      </div>

      <div className="dash-grid">
        <div className="card span-6">
          <CardHeader
            title="Retirement budget"
            subtitle={`${money(target.total)} a year · ${plan.targetTier} budget in today’s dollars`}
            action={
              <button type="button" className="link-more fire-link-btn" onClick={() => go("expenses")}>
                Plan expenses
              </button>
            }
          />
          {topGroups.length === 0 ? (
            <p className="card-sub">No retirement expenses planned yet.</p>
          ) : (
            <div className="rank">
              {topGroups.map(([g, v]) => (
                <div className="rank-row" key={g}>
                  <div className="rank-name">{FIRE_GROUP_LABEL[g as keyof typeof FIRE_GROUP_LABEL]}</div>
                  <div className="rank-val">{money(v * 12)}/yr</div>
                  <div className="rank-bar" style={{ gridColumn: "1 / -1" }}>
                    <i style={{ width: `${Math.min(100, ((v * 12) / Math.max(1, target.total)) * 100)}%`, background: FIRE_COLORS.moss }} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
        <div className="card span-6">
          <CardHeader
            title="Bridge to CPF LIFE"
            subtitle={`Retire at ${plan.retirementAge}, CPF LIFE from ${plan.cpf.lifeStartAge}`}
            action={
              <button type="button" className="link-more fire-link-btn" onClick={() => go("bridge")}>
                Open bridge
              </button>
            }
          />
          {noExpenses ? (
            <p className="card-sub">Set your retirement spending to size the bridge.</p>
          ) : (
          <div className="fire-kv">
            <div><span>Capital to reach CPF LIFE</span><b>{money(r.bridge.bridgeCapitalReal)}</b></div>
            <div><span>Capital to last to {plan.planningAge}</span><b>{money(r.bridge.totalCapitalReal)}</b></div>
            <div><span>Projected at {plan.retirementAge}</span><b>{money(r.bridge.projectedReal)}</b></div>
            <div>
              <span>{r.bridge.surplusReal >= 0 ? "Surplus" : "Shortfall"}</span>
              <b className={r.bridge.surplusReal >= 0 ? "pos" : "neg"}>{money(Math.abs(r.bridge.surplusReal))}</b>
            </div>
          </div>
          )}
          <p className="card-sub">Today’s dollars. CPF LIFE estimated at {money(r.cpfLifeMonthly)}/month from {plan.cpf.lifeStartAge} (nominal).</p>
        </div>
      </div>
    </>
  );
}

function shareOf(a: number, b: number): number {
  const total = Math.max(0, a) + Math.max(0, b);
  return total > 0 ? (Math.max(0, a) / total) * 100 : 50;
}

function Tile({
  label,
  value,
  note,
  source,
  loading,
  accent,
}: {
  label: string;
  value: string;
  note: string;
  source: Parameters<typeof SourceTag>[0]["source"];
  loading?: boolean;
  accent?: boolean;
}) {
  return (
    <div className={`stat fire-tile ${accent ? "fire-tile--accent" : ""}`}>
      <div className="fire-tile-top">
        <span className="lbl">{label}</span>
        <SourceTag source={source} />
      </div>
      <div className="val">{loading ? <Skeleton width={110} height={26} /> : value}</div>
      <div className="note">{note}</div>
    </div>
  );
}

function Timeline({ ctx }: { ctx: FireCtx }) {
  const { result: r, plan } = ctx;
  const start = Math.floor(r.ageNow);
  const end = Math.max(72, plan.cpf.lifeStartAge + 2);
  const span = Math.max(1, end - start);
  const items = [
    ...r.milestones,
    { key: "retire", label: "Planned retirement", age: plan.retirementAge, detail: "", reached: false },
  ]
    .filter((m) => m.age != null && m.age <= end)
    .sort((a, b) => (a.age ?? 0) - (b.age ?? 0));
  const decades: number[] = [];
  for (let a = Math.ceil(start / 5) * 5; a <= end; a += 5) if (a - start >= 3) decades.push(a);
  return (
    <div className="fire-timeline">
      <div className="fire-timeline-axis" aria-hidden="true">
        <span className="fire-timeline-now" style={{ left: 0 }}>Now · {start}</span>
        {decades.map((a) => (
          <span key={a} className="fire-timeline-tick" style={{ left: `${((a - start) / span) * 100}%` }}>
            {a}
          </span>
        ))}
      </div>
      <ol className="fire-timeline-list">
        {items.map((m) => {
          const left = Math.max(0, Math.min(100, (((m.age ?? start) - start) / span) * 100));
          const kind = ["coast", "lean", "regular", "fat"].includes(m.key) ? "fire" : m.key === "retire" ? "retire" : "sg";
          return (
            <li key={m.key} className={`fire-ms fire-ms--${kind} ${m.reached ? "reached" : ""} ${left > 55 ? "flip" : ""}`} style={{ ["--x" as string]: `${left}%` }}>
              <span className="fire-ms-dot" aria-hidden="true" />
              <span className="fire-ms-text">
                <b>{m.label}</b>
                <small>
                  {m.reached ? "Reached" : `Age ${ageLabel(m.age == null ? null : Math.ceil(m.age * 10) / 10)}`}
                </small>
              </span>
            </li>
          );
        })}
      </ol>
      {r.milestones.some((m) => ["coast", "lean", "regular", "fat"].includes(m.key) && m.age == null) ? (
        <p className="card-sub">Milestones not shown aren’t reached before 80 on this plan (Coast FIRE only counts before your retirement age).</p>
      ) : null}
    </div>
  );
}

/** The flat from the BTO planner, in one card — the full picture is under "BTO & home". */
function BtoImpactCard({ ctx }: { ctx: FireCtx }) {
  const { bto, go, result: r, snapshot: s } = ctx;
  if (!ctx.signedIn || s.isSample || !bto.ready) return null;
  const h = bto.housing;
  if (!bto.plan) {
    return (
      <div className="card">
        <CardHeader
          title="Buying a BTO flat?"
          subtitle="Add it in the BTO planner and the FIRE projection will include it"
          action={
            <button type="button" className="link-more fire-link-btn" onClick={() => go("home")}>
              BTO & home
            </button>
          }
        />
      </div>
    );
  }
  const keys = formatMonthLabel(bto.plan.milestones.keysYmd.slice(0, 7));
  const investAfter = h ? (h.schedule.investOverride?.monthly ?? s.monthlyContribution.value + h.you.monthlyCashChangeAfterKeys) : null;
  return (
    <div className="card">
      <CardHeader
        title={`Your BTO flat · ${bto.plan.prefs.projectName}`}
        subtitle={h ? `In the projection · keys ~${keys}` : "Not in the projection (turned off)"}
        action={
          <button type="button" className="link-more fire-link-btn" onClick={() => go("home")}>
            BTO & home
          </button>
        }
      />
      {h ? (
        <div className="fire-kv">
          <div><span>Price (BTO planner)</span><b>{money(h.price)}</b></div>
          <div><span>Your cash / CPF OA still to pay</span><b>{money(h.you.cashUpfront)} / {money(h.you.cpfUpfront)}</b></div>
          <div><span>Your instalment: OA + cash a month</span><b>{money(h.you.mortgageFromOa)} + {money(h.you.mortgageCash)}</b></div>
          <div><span>Monthly investing before → after keys</span><b>{money(s.monthlyContribution.value)} → {money(investAfter)}</b></div>
          <div><span>Your property equity today</span><b>{money(r.housing?.equityNow ?? 0)}</b></div>
        </div>
      ) : null}
    </div>
  );
}
