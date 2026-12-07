"use client";

import { useCallback, useDeferredValue, useEffect, useMemo, useState } from "react";
import { LoadErrorCallout } from "@/components/app/LoadErrorCallout";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { useAppSession } from "@/contexts/AppSessionContext";
import { useBtoPlannerData } from "@/hooks/useBtoPlannerData";
import { useFireData } from "@/hooks/useFireData";
import { useFirePlan } from "@/hooks/useFirePlan";
import { resolveBtoPlan, type BtoPlanSources, type ResolvedBtoPlan } from "@/lib/finance/bto-plan";
import { runFireEngine, type FireEngineInput, type FireResult } from "@/lib/fire/engine";
import { buildFireHousing, hasBtoPlan, type FireHousing } from "@/lib/fire/housing";
import { buildExpenseLines, type FireExpenseLine } from "@/lib/fire/expenses";
import type { FirePlan } from "@/lib/fire/plan";
import { buildFireSnapshot, type FireSnapshot } from "@/lib/fire/snapshot";
import { sgtTodayYmd } from "@/lib/time/sgt";
import type { BtoPlannerPrefs, DashboardState } from "@/lib/types";
import { notifySaveFailed } from "@/lib/ui/notify";
import { FireBridge } from "./FireBridge";
import { FireCalculator } from "./FireCalculator";
import { FireCpfPlanner } from "./FireCpfPlanner";
import { FireExpensePlanner } from "./FireExpensePlanner";
import { FireHome } from "./FireHome";
import { FireInvestments } from "./FireInvestments";
import { FireOverview } from "./FireOverview";
import { FireScenarios } from "./FireScenarios";
import { RangeField } from "./shared";

export type FireView =
  | "overview"
  | "calculator"
  | "expenses"
  | "investments"
  | "cpf"
  | "home"
  | "bridge"
  | "scenarios";

const VIEWS: { value: FireView; label: string; compact?: string }[] = [
  { value: "overview", label: "Overview" },
  { value: "calculator", label: "FIRE calculator", compact: "Calculator" },
  { value: "expenses", label: "Expenses" },
  { value: "investments", label: "Investments" },
  { value: "cpf", label: "CPF & SRS", compact: "CPF" },
  { value: "home", label: "BTO & home", compact: "Home" },
  { value: "bridge", label: "Retirement bridge", compact: "Bridge" },
  { value: "scenarios", label: "Scenarios" },
];

export type FireCtx = {
  plan: FirePlan;
  update: (patch: Partial<FirePlan> | ((prev: FirePlan) => FirePlan)) => void;
  result: FireResult;
  snapshot: FireSnapshot;
  lines: FireExpenseLine[];
  state: DashboardState;
  signedIn: boolean;
  /** Set the target budget's annual total (today's dollars) — scales the expense plan. */
  setAnnualExpenses: (annual: number) => void;
  go: (view: FireView) => void;
  bto: FireBtoCtx;
  /** The engine's inputs without housing — for what-if runs on the same assumptions. */
  engineInput: Omit<FireEngineInput, "housing">;
};

/**
 * The BTO planner as the FIRE page sees it. `plan` is the BTO planner's own calculation
 * (resolveBtoPlan); `housing` is that plan placed on the FIRE timeline. A what-if `draft` changes
 * the BTO planner's settings for this page only until it is saved — through the BTO planner's own
 * save path, so there is never a second copy of the plan.
 */
export type FireBtoCtx = {
  ready: boolean;
  loadError: string | null;
  reload: () => void;
  sources: BtoPlanSources;
  plan: ResolvedBtoPlan | null;
  housing: FireHousing | null;
  /** Saved BTO planner settings. */
  saved: BtoPlannerPrefs;
  draft: BtoPlannerPrefs | null;
  setDraft: (patch: Partial<BtoPlannerPrefs>) => void;
  discardDraft: () => void;
  saveDraft: () => Promise<void>;
  saving: boolean;
};

function initialView(): FireView {
  if (typeof window === "undefined") return "overview";
  const v = new URLSearchParams(window.location.search).get("view");
  return VIEWS.some((x) => x.value === v) ? (v as FireView) : "overview";
}

export function FirePage({
  state,
  setState,
}: {
  state: DashboardState;
  setState: (s: DashboardState | ((p: DashboardState) => DashboardState)) => void;
}) {
  const user = useAppSession();
  const signedIn = Boolean(user?.id);
  const todayYmd = sgtTodayYmd();
  const { plan, update, status, cloud } = useFirePlan(user?.id);
  const data = useFireData(state, user?.id, todayYmd);

  // The BTO planner's data, read through the same hook the BTO tab uses (saved plan, the
  // household's shared fields, partner's live CPF, logged contributions and payments).
  const btoData = useBtoPlannerData(state, setState);
  const btoReady =
    !btoData.household.loading &&
    !btoData.partnerCpfLoading &&
    !btoData.sharedBtoLoading &&
    !(btoData.household.paired && btoData.partnerCpf == null);
  const [btoDraft, setBtoDraftState] = useState<BtoPlannerPrefs | null>(null);
  const [btoSaving, setBtoSaving] = useState(false);
  const btoPrefs = btoDraft ?? btoData.savedPrefs;
  const btoSources = useMemo<BtoPlanSources>(
    () => ({
      prefs: btoPrefs,
      selfOA: state.oa,
      partnerOALive: btoData.partnerOALive,
      contribOA: { self: btoData.selfMonthlyFromContrib, partner: btoData.partnerMonthlyFromContrib },
      dateOfBirth: state.dateOfBirth,
      loans: state.loans,
      otherLoans: state.otherLoans,
      payments: btoData.btoPayments,
      todayYmd,
    }),
    [
      btoPrefs,
      state.oa,
      state.dateOfBirth,
      state.loans,
      state.otherLoans,
      btoData.partnerOALive,
      btoData.selfMonthlyFromContrib,
      btoData.partnerMonthlyFromContrib,
      btoData.btoPayments,
      todayYmd,
    ]
  );
  const deferredBtoSources = useDeferredValue(btoSources);
  const btoPlan = useMemo(
    () => (signedIn && btoReady && deferredBtoSources.prefs.price > 0 ? resolveBtoPlan(deferredBtoSources) : null),
    [signedIn, btoReady, deferredBtoSources]
  );
  const setBtoDraft = useCallback(
    (patch: Partial<BtoPlannerPrefs>) => setBtoDraftState((prev) => ({ ...(prev ?? btoData.savedPrefs), ...patch })),
    [btoData.savedPrefs]
  );
  const saveBtoDraft = useCallback(async () => {
    if (!btoDraft) return;
    setBtoSaving(true);
    try {
      await btoData.savePrefs(btoDraft);
      setBtoDraftState(null);
      console.info("[FirePage] BTO what-if saved to the BTO plan");
    } catch (e) {
      console.error("[FirePage] BTO save failed", e);
      notifySaveFailed("your BTO plan", e);
    } finally {
      setBtoSaving(false);
    }
  }, [btoDraft, btoData]);
  const [view, setView] = useState<FireView>("overview");
  useEffect(() => setView(initialView()), []);

  const go = useCallback((v: FireView) => {
    setView(v);
    const url = new URL(window.location.href);
    if (v === "overview") url.searchParams.delete("view");
    else url.searchParams.set("view", v);
    window.history.replaceState(null, "", url.toString());
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, []);

  // Sliders update `plan` instantly; the heavier projection follows a frame later.
  const deferredPlan = useDeferredValue(plan);

  const snapshot = useMemo(
    () =>
      buildFireSnapshot({
        state,
        wealth: data.wealth,
        spending: data.spending,
        plan: deferredPlan,
        todayYmd,
        budgetMonthlyInvest: data.budgetMonthlyInvest,
      }),
    [state, data.wealth, data.spending, deferredPlan, todayYmd, data.budgetMonthlyInvest]
  );

  const lines = useMemo(
    () => buildExpenseLines(snapshot.spendingCategories.value, deferredPlan),
    [snapshot.spendingCategories.value, deferredPlan]
  );

  const housing = useMemo(() => {
    if (!hasBtoPlan(btoPlan) || !deferredPlan.housing.includeBto || snapshot.isSample) return null;
    const ageNow = snapshot.age.value ?? 35;
    return buildFireHousing(btoPlan, deferredPlan.housing, {
      ageNow,
      planningAge: Math.max(deferredPlan.planningAge, Math.ceil(ageNow) + 1),
      inflation: deferredPlan.inflation,
    });
  }, [btoPlan, deferredPlan.housing, deferredPlan.planningAge, deferredPlan.inflation, snapshot.isSample, snapshot.age.value]);

  const engineInput = useMemo<Omit<FireEngineInput, "housing">>(
    () => ({
      plan: deferredPlan,
      ageNow: snapshot.age.value,
      cohortYear: snapshot.cohortYear,
      todayYmd,
      accessibleNow: snapshot.accessible.total,
      monthlyContribution: snapshot.monthlyContribution.value,
      monthlySalary: snapshot.monthlySalary.value,
      cpf: snapshot.cpf.value,
      expenseLines: lines,
    }),
    [deferredPlan, snapshot, todayYmd, lines]
  );

  const result = useMemo(() => runFireEngine({ ...engineInput, housing }), [engineInput, housing]);

  const setAnnualExpenses = useCallback(
    (annual: number) => {
      const v = Math.max(0, annual);
      if (result.expenses.source === "records") {
        const unscaled = result.expenses[plan.targetTier].total / (plan.expenseScale || 1);
        if (unscaled > 0) update({ expenseScale: v / unscaled });
      } else {
        // Manual figure is the comfortable budget; the target tier may scale from it.
        const ratio =
          result.expenses.comfortable.total > 0
            ? result.expenses[plan.targetTier].total / result.expenses.comfortable.total
            : 1;
        update({ manualAnnualExpenses: v / (ratio || 1) / (plan.expenseScale || 1) });
      }
    },
    [result.expenses, plan.targetTier, plan.expenseScale, update]
  );

  const bto: FireBtoCtx = {
    ready: btoReady,
    loadError: btoData.loadError,
    reload: btoData.reloadFailed,
    sources: btoSources,
    plan: btoPlan,
    housing,
    saved: btoData.savedPrefs,
    draft: btoDraft,
    setDraft: setBtoDraft,
    discardDraft: () => setBtoDraftState(null),
    saveDraft: saveBtoDraft,
    saving: btoSaving,
  };
  const ctx: FireCtx = { plan, update, result, snapshot, lines, state, signedIn, setAnnualExpenses, go, bto, engineInput };
  const loading = data.loading || (signedIn && !btoReady);

  const saveLabel =
    status === "saving" ? "Saving…" : status === "error" ? "Not saved" : status === "saved" ? (cloud ? "Saved" : "Saved in this browser") : "";

  return (
    <section className="panel on dash fire">
      {data.errors.cards || data.errors.flows ? (
        <LoadErrorCallout title="Some of your records didn’t load." onRetry={data.reload}>
          {data.errors.flows
            ? "Recorded spending is unavailable, so expenses fall back to your Budget or a manual figure."
            : "Card balances may be missing, so liabilities and accessible assets may be off."}
        </LoadErrorCallout>
      ) : null}

      {snapshot.isSample ? (
        <div className="callout fire-sample" role="status">
          <span className="ico">Sample</span>
          <span>
            You’re looking at <b>sample figures</b>, not your records. Every number marked “Sample” is
            made up for illustration.
          </span>
          <button type="button" className="btn ghost sm" onClick={() => update({ useSampleData: false })}>
            Use my records
          </button>
        </div>
      ) : null}

      <div className="fire-toolbar">
        <SegmentedControl options={VIEWS} value={view} onChange={go} label="FIRE planner sections" className="fire-tabs" />
        <span className="fire-save" aria-live="polite">
          {saveLabel}
        </span>
      </div>

      {btoDraft ? (
        <div className="callout fire-sample fire-whatif" role="status">
          <span className="ico">What-if</span>
          <span>
            Every figure on this page is using <b>unsaved BTO changes</b>
            {btoDraft.price !== btoData.savedPrefs.price ? ` (price ${moneyShort(btoDraft.price)})` : ""}. Save
            them to your BTO plan, or discard to go back to the saved plan.
          </span>
          <span className="fire-whatif-actions">
            <button type="button" className="btn sm" onClick={() => void saveBtoDraft()} disabled={btoSaving || Boolean(btoData.loadError)}>
              {btoSaving ? "Saving…" : "Save to BTO plan"}
            </button>
            <button type="button" className="btn ghost sm" onClick={() => setBtoDraftState(null)} disabled={btoSaving}>
              Discard
            </button>
          </span>
        </div>
      ) : null}

      <MissingDataPrompts ctx={ctx} loading={loading} />

      {view === "overview" ? <FireOverview ctx={ctx} loading={loading} /> : null}
      {view === "calculator" ? <FireCalculator ctx={ctx} /> : null}
      {view === "expenses" ? <FireExpensePlanner ctx={ctx} /> : null}
      {view === "investments" ? <FireInvestments ctx={ctx} /> : null}
      {view === "cpf" ? <FireCpfPlanner ctx={ctx} /> : null}
      {view === "home" ? <FireHome ctx={ctx} loading={loading} /> : null}
      {view === "bridge" ? <FireBridge ctx={ctx} /> : null}
      {view === "scenarios" ? <FireScenarios ctx={ctx} /> : null}

      <p className="card-sub fire-disclaimer">
        Projections use the assumptions shown and CPF Board / IRAS rules as at Dec 2026. They are
        estimates for planning, not financial advice — returns, inflation and CPF rules will change.
        Check CPF LIFE figures with CPF’s Monthly Payout Estimator.
      </p>
    </section>
  );
}

/** Asks for the two figures nothing can be projected without, inline, instead of blocking. */
function MissingDataPrompts({ ctx, loading }: { ctx: FireCtx; loading: boolean }) {
  const { result, plan, update, snapshot } = ctx;
  if (snapshot.isSample || loading || result.missing.length === 0) return null;
  const needAge = result.missing.includes("age");
  const needExpenses = result.missing.includes("expenses");
  return (
    <div className="card fire-missing">
      <div className="fire-missing-text">
        <h3>A couple of details to start</h3>
        <p className="card-sub">
          {needAge ? "Your age sets the timeline and your CPF rates. " : ""}
          {needExpenses
            ? "No spending is recorded yet, so enter roughly what you’d spend a year in retirement (today’s dollars). "
            : ""}
          You can also add your date of birth in Me and log expenses — the planner will pick them up.
        </p>
        {!ctx.signedIn || (needAge && needExpenses) ? (
          <button type="button" className="btn ghost sm" onClick={() => update({ useSampleData: true })}>
            Explore with sample figures instead
          </button>
        ) : null}
      </div>
      <div className="fire-missing-fields">
        {needAge ? (
          <RangeField
            label="Your age"
            kind="age"
            value={plan.manualAge ?? result.ageNow}
            min={18}
            max={75}
            step={1}
            onChange={(v) => update({ manualAge: Math.round(v) })}
          />
        ) : null}
        {needExpenses ? (
          <RangeField
            label="Retirement spending a year"
            kind="money"
            value={plan.manualAnnualExpenses ?? 0}
            min={0}
            max={250_000}
            step={1_000}
            onChange={(v) => update({ manualAnnualExpenses: v })}
          />
        ) : null}
      </div>
    </div>
  );
}

/** The six inputs every FIRE view shares — the same values drive every chart. */
export function PlanControls({ ctx, title = "Your plan" }: { ctx: FireCtx; title?: string }) {
  const { plan, update, result, snapshot } = ctx;
  const annual = result.expenses[plan.targetTier].total;
  const contributionFromBudget = plan.monthlyContribution == null;
  return (
    <div className="card fire-controls">
      <div className="card-head">
        <div className="card-head-text">
          <h3>{title}</h3>
          <div className="card-sub">Every chart on this page updates as you change these.</div>
        </div>
      </div>
      <RangeField
        label="Retirement age"
        kind="age"
        value={plan.retirementAge}
        min={Math.max(25, Math.ceil(result.ageNow))}
        max={70}
        step={1}
        onChange={(v) => update({ retirementAge: Math.round(v) })}
        hint={`You are ${Math.floor(result.ageNow)}. CPF LIFE can start from 65.`}
      />
      <RangeField
        label="Annual retirement expenses"
        kind="money"
        value={Math.round(annual)}
        min={0}
        max={Math.max(250_000, Math.ceil(annual / 10_000) * 10_000)}
        step={500}
        onChange={ctx.setAnnualExpenses}
        hint={
          plan.expenseScale !== 1 && result.expenses.source === "records" ? (
            <>
              {Math.round(plan.expenseScale * 100)}% of your line-by-line plan ·{" "}
              <button type="button" className="fire-link" onClick={() => update({ expenseScale: 1 })}>
                Reset
              </button>
            </>
          ) : (
            "Today’s dollars, your target budget. Edit line by line under Expenses."
          )
        }
      />
      <RangeField
        label="Withdrawal rate"
        kind="pct"
        value={plan.withdrawalRate}
        min={0.02}
        max={0.06}
        step={0.0025}
        onChange={(v) => update({ withdrawalRate: v })}
        hint="3–3.5% suits retirements of 40+ years; 4% was designed for 30."
      />
      <RangeField
        label="Monthly investing"
        kind="money"
        value={Math.round(snapshot.monthlyContribution.value)}
        min={0}
        max={Math.max(10_000, Math.ceil(snapshot.monthlyContribution.value / 1_000) * 1_000)}
        step={50}
        onChange={(v) => update({ monthlyContribution: v })}
        hint={
          contributionFromBudget ? (
            "From your Budget’s investing lines and ILP premiums."
          ) : (
            <>
              Entered here ·{" "}
              <button type="button" className="fire-link" onClick={() => update({ monthlyContribution: null })}>
                Use Budget
              </button>
            </>
          )
        }
      />
      <RangeField
        label="Expected return (before fees)"
        kind="pct"
        value={plan.expectedReturn}
        min={0}
        max={0.12}
        step={0.0025}
        onChange={(v) => update({ expectedReturn: v })}
        hint={`Fees ${pctShort(plan.investmentFee)} → ${pctShort(result.realNetReturn)} a year after fees and inflation.`}
      />
      <RangeField
        label="Inflation"
        kind="pct"
        value={plan.inflation}
        min={0}
        max={0.06}
        step={0.0025}
        onChange={(v) => update({ inflation: v })}
        hint="MAS expects core inflation of 1.5–2.5% in 2027."
      />
    </div>
  );
}

function moneyShort(n: number): string {
  return `$${Math.round(n).toLocaleString("en-US")}`;
}

function pctShort(r: number): string {
  return `${Number((r * 100).toFixed(2))}%`;
}
