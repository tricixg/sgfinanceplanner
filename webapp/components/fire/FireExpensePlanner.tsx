"use client";

import { useMemo } from "react";
import type { ChartData } from "chart.js";
import { ChartBox } from "@/components/ChartBox";
import { DecimalInput } from "@/components/DecimalInput";
import { CardHeader } from "@/components/ui/CardHeader";
import { EmptyState } from "@/components/ui/States";
import { nominalExpensesAt, realExpensesAt, retirementGroupTotals } from "@/lib/fire/expenses";
import {
  DEFAULT_TIER_MULTIPLIERS,
  ESSENTIAL_GROUPS,
  FIRE_EXPENSE_GROUPS,
  FIRE_GROUP_LABEL,
  type BudgetTier,
  type FireExpenseGroup,
  type FireExpenseOverride,
} from "@/lib/fire/plan";
import type { FireCtx } from "./FirePage";
import { Explainer, FIRE_COLORS, RangeField, SourceTag, money, moneyFull, moneyChartOptions, pct } from "./shared";

const TIERS: { key: BudgetTier; name: string; fire: string }[] = [
  { key: "basic", name: "Basic", fire: "Lean FIRE" },
  { key: "comfortable", name: "Comfortable", fire: "Regular FIRE" },
  { key: "premium", name: "Premium", fire: "Fat FIRE" },
];

function newId(): string {
  return `custom-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function FireExpensePlanner({ ctx }: { ctx: FireCtx }) {
  const { plan, update, result: r, lines, snapshot } = ctx;
  const source = snapshot.spendingCategories;
  const tier = r.expenses[plan.targetTier];
  const scale = plan.expenseScale || 1;

  const setOverride = (id: string, patch: FireExpenseOverride) =>
    update((prev) => ({
      ...prev,
      expenseOverrides: { ...prev.expenseOverrides, [id]: { ...prev.expenseOverrides[id], ...patch } },
    }));
  const setCustom = (id: string, patch: Partial<{ label: string; group: FireExpenseGroup; monthly: number }>) =>
    update((prev) => ({
      ...prev,
      customExpenses: prev.customExpenses.map((c) => (c.id === id ? { ...c, ...patch } : c)),
    }));
  const removeCustom = (id: string) =>
    update((prev) => ({ ...prev, customExpenses: prev.customExpenses.filter((c) => c.id !== id) }));
  const addCustom = () =>
    update((prev) => ({
      ...prev,
      customExpenses: [...prev.customExpenses, { id: newId(), label: "", group: "travel", monthly: 300 }],
    }));
  const resetLine = (id: string) =>
    update((prev) => {
      const next = { ...prev.expenseOverrides };
      delete next[id];
      return { ...prev, expenseOverrides: next };
    });

  const currentTotal = lines.reduce((s, l) => s + (l.custom ? 0 : l.currentMonthly), 0);
  const plannedTotal = lines.reduce((s, l) => s + (l.endsAtRetirement ? 0 : l.retirementMonthly), 0);

  const groups = useMemo(() => {
    const g = retirementGroupTotals(lines, plan.targetTier, plan);
    return FIRE_EXPENSE_GROUPS.map((k) => ({ key: k, monthly: g[k] * scale }))
      .filter((x) => x.monthly > 0)
      .sort((a, b) => b.monthly - a.monthly);
  }, [lines, plan, scale]);
  const groupMax = Math.max(1, ...groups.map((g) => g.monthly));

  const chart = useMemo(() => {
    const start = Math.floor(r.ageNow);
    const end = Math.min(plan.planningAge, 95);
    const ages: number[] = [];
    for (let a = start; a <= end; a += 1) ages.push(a);
    const general = ages.map((a) => (a >= plan.retirementAge ? tier.general : null));
    const health = ages.map((a) =>
      a >= plan.retirementAge ? realExpensesAt(tier, a - r.ageNow, plan.inflation, plan.healthcareInflation) - tier.general : null
    );
    const nominal = ages.map((a) =>
      a >= plan.retirementAge ? nominalExpensesAt(tier, a - r.ageNow, plan.inflation, plan.healthcareInflation) : null
    );
    const data: ChartData<"bar" | "line"> = {
      labels: ages.map(String),
      datasets: [
        {
          type: "bar",
          label: "Everyday spending (today’s $)",
          data: general,
          backgroundColor: FIRE_COLORS.moss,
          borderColor: "#fff",
          borderWidth: { top: 2, right: 0, bottom: 0, left: 0 },
          stack: "real",
          borderRadius: 3,
        },
        {
          type: "bar",
          label: "Healthcare (today’s $)",
          data: health,
          backgroundColor: FIRE_COLORS.gold,
          borderColor: "#fff",
          borderWidth: { top: 0, right: 0, bottom: 2, left: 0 },
          stack: "real",
          borderRadius: 3,
        },
        {
          type: "line",
          label: "Total in future dollars",
          data: nominal,
          borderColor: FIRE_COLORS.ink,
          borderDash: [5, 4],
          borderWidth: 1.5,
          pointRadius: 0,
          tension: 0.2,
        },
      ],
    };
    return data;
  }, [r.ageNow, plan, tier]);

  const hasLines = lines.length > 0;

  return (
    <>
      <div className="grid g3 fire-tiles">
        {TIERS.map((t) => {
          const e = r.expenses[t.key];
          const on = t.key === plan.targetTier;
          return (
            <button
              key={t.key}
              type="button"
              className={`stat fire-tile fire-tier ${on ? "fire-tile--accent on" : ""}`}
              aria-pressed={on}
              onClick={() => update({ targetTier: t.key })}
            >
              <div className="fire-tile-top">
                <span className="lbl">{t.name} budget</span>
                <span className="fire-tag">{on ? "Target" : t.fire}</span>
              </div>
              <div className="val">{money(e.total)}<small>/yr</small></div>
              <div className="note">
                {money(e.total / 12)}/mo · {t.fire} {money(r.numbers[t.key === "basic" ? "lean" : t.key === "comfortable" ? "regular" : "fat"])}
              </div>
            </button>
          );
        })}
      </div>

      <div className="dash-grid">
        <div className="card span-8">
          <CardHeader
            title="Retirement expenses, line by line"
            subtitle={
              source.source === "missing" || !hasLines
                ? "No spending recorded yet — add lines below or set a yearly figure."
                : `Starting from ${source.note ?? "your records"}. Monthly, today’s dollars.`
            }
            action={<SourceTag source={source.source === "missing" ? "manual" : source.source} />}
          />
          {!hasLines ? (
            <EmptyState title="Nothing to plan from yet">
              Log some expenses or set up your Budget and they’ll appear here. Meanwhile, add lines
              yourself or use the yearly figure on the Overview.
            </EmptyState>
          ) : (
            <div className="fire-table-wrap">
              <table className="fire-table fire-lines">
                <thead>
                  <tr>
                    <th scope="col">Expense</th>
                    <th scope="col">Group</th>
                    <th scope="col" className="num">Now</th>
                    <th scope="col" className="num">In retirement</th>
                    <th scope="col">Stops at retirement</th>
                    <th scope="col"><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody>
                  {lines.map((l) => (
                    <tr key={l.id} className={l.endsAtRetirement ? "off" : ""}>
                      <th scope="row">
                        {l.custom ? (
                          <input
                            className="fire-input"
                            value={plan.customExpenses.find((c) => c.id === l.id)?.label ?? ""}
                            placeholder="New expense"
                            aria-label="Expense name"
                            onChange={(e) => setCustom(l.id, { label: e.target.value.slice(0, 60) })}
                          />
                        ) : (
                          <span>{l.label}</span>
                        )}
                        {l.custom ? <span className="fire-tag">Added</span> : null}
                      </th>
                      <td className="fire-line-group">
                        <select
                          className="fire-select"
                          value={l.group}
                          aria-label={`Group for ${l.label}`}
                          onChange={(e) => {
                            const group = e.target.value as FireExpenseGroup;
                            if (l.custom) setCustom(l.id, { group });
                            else setOverride(l.id, { group });
                          }}
                        >
                          {FIRE_EXPENSE_GROUPS.map((g) => (
                            <option key={g} value={g}>
                              {FIRE_GROUP_LABEL[g]}
                            </option>
                          ))}
                        </select>
                        {l.guessed ? <span className="fire-guess" title="Guessed from the name — change it if wrong">guessed</span> : null}
                      </td>
                      <td className="num muted fire-line-now" data-label="Now">{l.custom ? "—" : moneyFull(l.currentMonthly)}</td>
                      <td className="num fire-line-retire" data-label="In retirement">
                        <span className="fire-field-box fire-field-box--sm">
                          <span aria-hidden="true">$</span>
                          <DecimalInput
                            value={Math.round(l.retirementMonthly)}
                            min={0}
                            max={100_000}
                            step={1}
                            aria-label={`Monthly ${l.label} in retirement`}
                            onChange={(v) => {
                              if (l.custom) setCustom(l.id, { monthly: Math.max(0, v) });
                              else setOverride(l.id, { retirementMonthly: Math.max(0, v) });
                            }}
                          />
                        </span>
                      </td>
                      <td className="fire-line-stops">
                        {l.custom ? (
                          <span className="muted">—</span>
                        ) : (
                          <label className="fire-check">
                            <input
                              type="checkbox"
                              checked={l.endsAtRetirement}
                              onChange={(e) => setOverride(l.id, { endsAtRetirement: e.target.checked })}
                            />
                            <span>{l.endsAtRetirement ? "Stops" : "Continues"}</span>
                          </label>
                        )}
                      </td>
                      <td className="fire-row-actions">
                        {l.custom ? (
                          <button type="button" className="btn del sm" onClick={() => removeCustom(l.id)} aria-label={`Remove ${l.label}`}>
                            Remove
                          </button>
                        ) : plan.expenseOverrides[l.id] ? (
                          <button type="button" className="fire-link" onClick={() => resetLine(l.id)}>
                            Reset
                          </button>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <th scope="row" colSpan={2}>Total a month</th>
                    <td className="num fire-line-now" data-label="Now">{moneyFull(currentTotal)}</td>
                    <td className="num fire-line-retire" data-label="In retirement"><b>{moneyFull(plannedTotal)}</b></td>
                    <td colSpan={2} className="muted fire-line-pct">
                      {currentTotal > 0 ? `${pct(plannedTotal / currentTotal)} of today` : ""}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
          <div className="fire-actions">
            <button type="button" className="btn ghost sm" onClick={addCustom}>
              Add a retirement expense
            </button>
            {scale !== 1 ? (
              <span className="card-sub">
                The yearly slider scales every line to {Math.round(scale * 100)}%.{" "}
                <button type="button" className="fire-link" onClick={() => update({ expenseScale: 1 })}>
                  Use lines as entered
                </button>
              </span>
            ) : null}
          </div>
          <p className="card-sub">
            “In retirement” is the comfortable budget. Lines marked “Stops” (loan instalments, commuting,
            investing) drop out. Changes here never touch your recorded expenses.
          </p>
        </div>

        <div className="card span-4">
          <CardHeader title="Where it goes" subtitle={`${TIERS.find((t) => t.key === plan.targetTier)?.name} budget, per month`} />
          {groups.length === 0 ? (
            <p className="card-sub">No retirement spending planned.</p>
          ) : (
            <div className="rank">
              {groups.map((g) => (
                <div className="rank-row" key={g.key}>
                  <div className="rank-name">
                    <span>{FIRE_GROUP_LABEL[g.key]}</span>
                    {!ESSENTIAL_GROUPS.has(g.key) ? <small className="fire-guess">discretionary</small> : null}
                  </div>
                  <div className="rank-val">{money(g.monthly)}</div>
                  <div className="rank-bar" style={{ gridColumn: "1 / -1" }}>
                    <i style={{ width: `${(g.monthly / groupMax) * 100}%`, background: g.key === "healthcare" ? FIRE_COLORS.gold : FIRE_COLORS.moss }} />
                  </div>
                </div>
              ))}
            </div>
          )}
          <h4 className="fire-mini-head">Budget levels</h4>
          <p className="card-sub">How each level scales essential and discretionary spending.</p>
          <div className="fire-mult fire-mult--head" aria-hidden="true">
            <span />
            <small>Essentials</small>
            <small>Discretionary</small>
          </div>
          {TIERS.map((t) => (
            <div key={t.key} className="fire-mult">
              <span>{t.name}</span>
              <MultInput
                label={`${t.name} essentials`}
                value={plan.tierMultipliers[t.key].essential}
                onChange={(v) =>
                  update((prev) => ({
                    ...prev,
                    tierMultipliers: { ...prev.tierMultipliers, [t.key]: { ...prev.tierMultipliers[t.key], essential: v } },
                  }))
                }
              />
              <MultInput
                label={`${t.name} discretionary`}
                value={plan.tierMultipliers[t.key].discretionary}
                onChange={(v) =>
                  update((prev) => ({
                    ...prev,
                    tierMultipliers: { ...prev.tierMultipliers, [t.key]: { ...prev.tierMultipliers[t.key], discretionary: v } },
                  }))
                }
              />
            </div>
          ))}
          <button
            type="button"
            className="fire-link"
            onClick={() => update({ tierMultipliers: structuredClone(DEFAULT_TIER_MULTIPLIERS) })}
          >
            Reset levels
          </button>
        </div>
      </div>

      <div className="dash-grid">
        <div className="card span-8">
          <CardHeader
            title="Retirement spending by age"
            subtitle="Bars in today’s dollars; the dashed line is the same spending in future dollars"
          />
          <ChartBox
            type="bar"
            data={chart as ChartData}
            options={moneyChartOptions({ stacked: true, tooltipTitle: (l) => `Age ${l}` })}
            ariaLabel="Stacked bar chart of retirement spending by age, everyday and healthcare, with a dashed line for future dollars"
          />
          <p className="card-sub">
            In today’s dollars only healthcare grows, by the gap between healthcare and general
            inflation. The dashed line applies general inflation once, so you can see the cheques
            you’ll actually write.
          </p>
        </div>
        <div className="card span-4">
          <CardHeader title="Inflation" subtitle="Applied once, at the rates you set" />
          <RangeField
            label="General inflation"
            kind="pct"
            value={plan.inflation}
            min={0}
            max={0.06}
            step={0.0025}
            onChange={(v) => update({ inflation: v })}
            hint="Housing, food, transport, insurance, travel, lifestyle and family."
          />
          <RangeField
            label="Healthcare inflation"
            kind="pct"
            value={plan.healthcareInflation}
            min={0}
            max={0.1}
            step={0.0025}
            onChange={(v) => update({ healthcareInflation: v })}
            hint="Medical costs have tended to rise faster than prices overall."
          />
          <Explainer title="Why one inflation rate for most groups?">
            <p>
              Category-level forecasts aren’t published for Singapore, and a rate per group would
              suggest precision the data doesn’t have. Healthcare is the one group where a separate,
              higher rate changes the answer, so it gets its own.
            </p>
          </Explainer>
        </div>
      </div>
    </>
  );
}

function MultInput({ label, value, onChange }: { label: string; value: number; onChange: (v: number) => void }) {
  return (
    <span className="fire-field-box fire-field-box--sm">
      <DecimalInput value={Number(value.toFixed(2))} min={0} max={5} aria-label={`${label} multiplier`} onChange={(v) => onChange(Math.max(0, Math.min(5, v)))} />
      <span aria-hidden="true">×</span>
    </span>
  );
}
