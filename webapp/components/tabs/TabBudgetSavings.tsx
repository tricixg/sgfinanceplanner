"use client";

import { useCallback, useContext, useEffect, useRef, useState } from "react";
import type {
  BudgetItem,
  DashboardState,
  RecurringInvestment,
  RecurringSubscription,
} from "@/lib/types";
import {
  budgetProjection,
  budgetVerdict,
  monthlyInvestContributionWithIlp,
  takeHomeForMonth,
} from "@/lib/finance";
import type { SavingsSnapshot } from "@/lib/savings/types";
import { useSavings } from "@/hooks/useSavings";
import { fmt, fmt2, currentYm, formatMonthLabel } from "@/lib/finance/helpers";
import { addMonthsYm } from "@/lib/finance/calendar";
import {
  budgetMonthStatus,
  isBudgetMonthEditable,
  resolveBudgetMonth,
} from "@/lib/budget/monthly";
import { fetchJsonEarly } from "@/lib/early-fetch";
import type { BudgetExpenseSummary, CategoryBudgetSummary } from "@/lib/expenses/budget-summary";
import { normalizeCategoryKey } from "@/lib/expenses/budget-match";
import type { AutoCategory } from "@/lib/expenses/auto-category-ids";
import { ChartBox } from "@/components/ChartBox";
import { DecimalInput } from "@/components/DecimalInput";
import { AppDataContext } from "@/contexts/app-data-contexts";
import { useDomainEvent } from "@/hooks/useDomainEvent";
import {
  COMPUTED_BNPL_LABEL,
  COMPUTED_DEBT_LABEL,
  budgetBalanceLabel,
  computedDebtMonthly,
  COMPUTED_INSURANCE_LABEL,
  COMPUTED_ILP_LABEL,
  COMPUTED_SAVINGS_LABEL,
  computedSavingsMonthly,
  defaultBudgetTemplate,
  recurringFloorsByBudgetLine,
} from "@/lib/finance/budget";
import { computedLinesForMonth } from "@/lib/finance/computed-months";
import { buildCategoryColors, FLOW_COLORS } from "@/lib/finance/category-colors";
import { useDomainLoadError } from "@/hooks/useDomainLoadError";
import { LoadErrorCallout } from "@/components/app/LoadErrorCallout";

type Props = {
  state: DashboardState;
  setState: (s: DashboardState | ((p: DashboardState) => DashboardState)) => void;
  savings?: SavingsSnapshot | null;
};

const BUDGET_TYPES: BudgetItem["type"][] = ["fixed", "spend", "invest"];

const TYPE_TAG: Record<BudgetItem["type"], string> = {
  fixed: "t-end",
  spend: "t-soon",
  save: "t-live",
  invest: "t-live",
};

type BudgetRow = { b: BudgetItem; i: number };

function lookupCategorySpend(
  summary: BudgetExpenseSummary | null,
  line: BudgetItem
): CategoryBudgetSummary | null {
  if (!summary || (line.type !== "fixed" && line.type !== "spend")) return null;
  const all = [...summary.categories, ...summary.zeroAllocated];
  if (line.id) {
    return all.find((c) => c.budgetLineId === line.id) ?? null;
  }
  const key = normalizeCategoryKey(line.cat ?? "");
  return all.find((c) => normalizeCategoryKey(c.category) === key) ?? null;
}

function lookupComputedSpend(
  summary: BudgetExpenseSummary | null,
  kind: AutoCategory
): CategoryBudgetSummary | null {
  return summary?.computedCategories?.find((c) => c.autoCategory === kind) ?? null;
}

function splitBudgetRows(budget: BudgetItem[]): {
  allocated: BudgetRow[];
  zeroAllocated: BudgetRow[];
} {
  const withIndex = budget.map((b, i) => ({ b, i }));
  return {
    allocated: withIndex.filter(({ b }) => b.amt > 0),
    zeroAllocated: withIndex.filter(({ b }) => b.amt <= 0),
  };
}

export const budgetExpenseSummaryUrl = (ym: string) => `/api/expenses/summary?ym=${ym}`;
export const BUDGET_SUBSCRIPTIONS_URL = "/api/recurring-subscriptions";
export const BUDGET_INVESTMENTS_URL = "/api/recurring-investments";

/** What the Budget tab requests on opening (it opens on the current month); see BudgetRoute. */
export function budgetOpeningUrls(ym: string): string[] {
  return [budgetExpenseSummaryUrl(ym), BUDGET_SUBSCRIPTIONS_URL, BUDGET_INVESTMENTS_URL];
}

export function TabBudgetSavings({
  state: S,
  setState,
  savings,
}: Props) {
  const appData = useContext(AppDataContext);
  const { bundle: savingsBundle } = useSavings();
  const savingsGoals = savingsBundle.goals;
  const [budRet, setBudRet] = useState(6);
  const [budYrs, setBudYrs] = useState(10);
  const [editingAllocation, setEditingAllocation] = useState(false);
  const [budgetSaving, setBudgetSaving] = useState(false);
  const [viewYm, setViewYm] = useState(currentYm);
  const [saveError, setSaveError] = useState("");
  // Data the budget page leans on besides the budget itself. Subscriptions and investments set
  // the per-line floors you cannot budget below, so editing waits until they have loaded.
  const [supportFailed, setSupportFailed] = useState<{
    summary?: boolean;
    subscriptions?: boolean;
    investments?: boolean;
  }>({});
  const markSupport = useCallback(
    (key: "summary" | "subscriptions" | "investments", failed: boolean) =>
      setSupportFailed((prev) => (Boolean(prev[key]) === failed ? prev : { ...prev, [key]: failed })),
    []
  );
  const todayYm = currentYm();
  const maxYm = addMonthsYm(todayYm, 1);
  const resolved = resolveBudgetMonth(S.budgetMonths ?? {}, viewYm);
  const viewBudget = resolved.sourceYm ? resolved.lines : S.budget;
  // A budget that failed to load is an empty list, not the user's budget: no editing until it loads.
  const budgetLoadError = useDomainLoadError("budget").error;
  const floorsUnavailable = Boolean(supportFailed.subscriptions || supportFailed.investments);
  const canEdit = isBudgetMonthEditable(viewYm, todayYm) && !budgetLoadError && !floorsUnavailable;
  const monthStatus = budgetMonthStatus(viewYm, todayYm);
  const [budgetDraft, setBudgetDraft] = useState<BudgetItem[]>(viewBudget);
  const viewYmRef = useRef(viewYm);
  viewYmRef.current = viewYm;
  const [expenseSummary, setExpenseSummary] = useState<BudgetExpenseSummary | null>(null);
  const [subscriptions, setSubscriptions] = useState<RecurringSubscription[]>([]);
  const [investments, setInvestments] = useState<RecurringInvestment[]>([]);
  const activeBudget = editingAllocation ? budgetDraft : viewBudget;
  const budgetState = { ...S, budget: activeBudget };
  const floors = recurringFloorsByBudgetLine(
    [...subscriptions, ...investments],
    viewYm
  );

  const loadExpenseSummary = useCallback(async () => {
    if (editingAllocation) return;
    try {
      const ym = viewYm;
      const { res, data } = await fetchJsonEarly<BudgetExpenseSummary & { error?: string }>(
        budgetExpenseSummaryUrl(ym)
      );
      if (res.ok && ym === viewYmRef.current) {
        setExpenseSummary(data);
        markSupport("summary", false);
        console.info("[TabBudgetSavings] expense summary loaded", { ym });
      } else if (!res.ok) {
        markSupport("summary", true);
      }
    } catch (e) {
      console.warn("[TabBudgetSavings] expense summary failed", e);
      markSupport("summary", true);
    }
  }, [editingAllocation, viewYm, markSupport]);

  useEffect(() => {
    setExpenseSummary(null);
  }, [viewYm]);

  const loadSubscriptions = useCallback(async () => {
    try {
      const { res, data } = await fetchJsonEarly<{ items?: RecurringSubscription[] }>(
        BUDGET_SUBSCRIPTIONS_URL
      );
      if (res.ok) {
        setSubscriptions(data.items ?? []);
        markSupport("subscriptions", false);
        console.info("[TabBudgetSavings] subscriptions loaded", { count: data.items?.length ?? 0 });
      } else {
        markSupport("subscriptions", true);
      }
    } catch (e) {
      console.warn("[TabBudgetSavings] subscriptions load failed", e);
      markSupport("subscriptions", true);
    }
  }, [markSupport]);

  const loadInvestments = useCallback(async () => {
    try {
      const { res, data } = await fetchJsonEarly<{ items?: RecurringInvestment[] }>(
        BUDGET_INVESTMENTS_URL
      );
      if (res.ok) {
        setInvestments(data.items ?? []);
        markSupport("investments", false);
        console.info("[TabBudgetSavings] investments loaded", { count: data.items?.length ?? 0 });
      } else {
        markSupport("investments", true);
      }
    } catch (e) {
      console.warn("[TabBudgetSavings] investments load failed", e);
      markSupport("investments", true);
    }
  }, [markSupport]);

  useEffect(() => {
    void loadExpenseSummary();
  }, [loadExpenseSummary, S.budgetMonths]);

  useEffect(() => {
    void loadSubscriptions();
    void loadInvestments();
  }, [loadSubscriptions, loadInvestments]);

  useDomainEvent(
    ["expense:changed", "budget:changed", "loans:changed", "recurring:changed"],
    () => {
      void loadExpenseSummary();
      void loadSubscriptions();
      void loadInvestments();
    }
  );

  const income = takeHomeForMonth(S, viewYm);
  const debt =
    lookupComputedSpend(expenseSummary, "debt")?.allocated ??
    computedDebtMonthly(S, viewYm);
  const viewComputed = computedLinesForMonth(S, viewYm);
  const insurancePrem = viewComputed.insurance;
  const ilpPrem = viewComputed.ilp;
  const savingsPrem = computedSavingsMonthly(savingsGoals, savingsBundle.myUserId, viewYm);
  // Buy Now Pay Later instalments due this month — computed server-side from the Recurring tab.
  const bnpl = lookupComputedSpend(expenseSummary, "bnpl")?.allocated ?? 0;
  const verdictBase = budgetVerdict(budgetState, viewYm, savingsPrem);
  const { alloc, invPct } = verdictBase;
  const left = verdictBase.left - bnpl;
  // Includes ILP premiums so the allocation projection grows them as investments.
  const monthlyInv = monthlyInvestContributionWithIlp(budgetState);
  const proj = budgetProjection(
    budgetState,
    monthlyInv,
    0,
    budRet,
    budYrs,
    savings,
    savingsPrem
  );
  const budgetLines = activeBudget.filter((b) => b.type !== "save");
  const { allocated: allocatedRows, zeroAllocated: zeroRows } =
    splitBudgetRows(activeBudget);
  /** Stable draft order while editing — avoid jumping between $0 and allocated sections. */
  const editBudgetRows: BudgetRow[] = editingAllocation
    ? budgetDraft.map((b, i) => ({ b, i }))
    : [];
  const balanceLbl = budgetBalanceLabel(left);

  const renderBudgetEditItem = ({ b, i }: BudgetRow) => {
    const rawFloor = b.id ? floors.get(b.id) ?? 0 : 0;
    const floor = b.ignoreFloor ? 0 : rawFloor;
    const linkedCount = b.id
      ? subscriptions.filter((s) => s.budgetLineId === b.id).length +
        investments.filter((inv) => inv.budgetLineId === b.id).length
      : 0;
    return (
      <div className="budget-item" key={b.id ?? `budget-line-${i}`} style={{ marginBottom: 14 }}>
        <div className="table-scroll">
        <div className="editrow budget-line">
          <input
            type="text"
            value={b.cat ?? ""}
            placeholder="Category name"
            onChange={(ev) => updateBudget(i, { cat: ev.target.value })}
          />
          <select
            value={b.type}
            onChange={(ev) =>
              updateBudget(i, { type: ev.target.value as BudgetItem["type"] })
            }
          >
            {BUDGET_TYPES.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
          <DecimalInput
            value={b.amt}
            step={1}
            min={Math.max(0, floor)}
            max={Math.round(income) || 1}
            onChange={(v) => updateBudget(i, { amt: v })}
            aria-label={`Budget amount for ${b.cat || "category"}`}
            style={{ width: 110 }}
          />
          <button type="button" className="btn del sm" onClick={() => removeBudgetLine(i)}>
            del
          </button>
        </div>
        </div>
        <input
          type="range"
          className="budget-slider"
          min={Math.max(0, floor)}
          max={Math.round(income) || 1}
          step={1}
          value={b.amt}
          onChange={(ev) => updateBudget(i, { amt: +ev.target.value })}
        />
        {floor > 0 ? (
          <span className="note">
            Min {fmt2(floor)} — covers {linkedCount} linked recurring item{linkedCount === 1 ? "" : "s"}
          </span>
        ) : null}
        {rawFloor > 0 ? (
          <label className="note" style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 4 }}>
            <input
              type="checkbox"
              checked={Boolean(b.ignoreFloor)}
              onChange={(ev) => toggleIgnoreFloor(i, ev.target.checked, rawFloor)}
            />
            Bypass recurring floor this month (e.g. reimbursed)
          </label>
        ) : null}
      </div>
    );
  };

  const renderComputedAllocationRow = (
    key: string,
    label: string,
    allocated: number
  ) => (
    <tr className="computed-row" key={key}>
      <td>{label}</td>
      <td>
        <span className="tag t-soon">auto</span>
      </td>
      <td className="num">{fmt2(allocated)}</td>
      <td className="num">—</td>
      <td className="num">—</td>
    </tr>
  );

  // ILP premiums are auto (from Investment) but count as investing, like invest lines.
  const renderAutoTags = (kind: AutoCategory) => (
    <>
      <span className="tag t-soon">auto</span>
      {kind === "ilp" ? (
        <span className={`tag ${TYPE_TAG.invest}`} style={{ marginLeft: 4 }}>
          invest
        </span>
      ) : null}
    </>
  );

  const renderComputedViewRow = (
    kind: AutoCategory,
    label: string,
    allocated: number
  ) => {
    const spend = lookupComputedSpend(expenseSummary, kind);
    return (
      <tr className="computed-row" key={kind}>
        <td>{label}</td>
        <td>{renderAutoTags(kind)}</td>
        <td className="num">{fmt2(allocated)}</td>
        <td className="num">{spend ? fmt2(spend.spent) : "—"}</td>
        <td className={`num ${spend && spend.remaining < 0 ? "neg" : ""}`}>
          {spend ? fmt2(spend.remaining) : "—"}
        </td>
      </tr>
    );
  };

  const renderBudgetViewRow = ({ b, i }: BudgetRow) => {
    const spend = lookupCategorySpend(expenseSummary, b);
    const floor = b.id ? floors.get(b.id) ?? 0 : 0;
    const underFloor = b.amt < floor;
    // Saves clamp up to the floor unless bypassed, so a current/next month under it was bypassed.
    const bypassed = underFloor && isBudgetMonthEditable(viewYm, todayYm);
    return (
      <tr key={i}>
        <td>{b.cat?.trim() || "Unnamed"}</td>
        <td>
          <span className={`tag ${TYPE_TAG[b.type]}`}>{b.type}</span>
        </td>
        <td className="num">
          {fmt2(b.amt)}
          {underFloor ? (
            <span className="tag t-end" style={{ marginLeft: 6 }}>
              {bypassed ? "floor bypassed" : "below recurring floor"}
            </span>
          ) : null}
        </td>
        {spend ? (
          <>
            <td className="num">{fmt2(spend.spent)}</td>
            <td className={`num ${spend.remaining < 0 ? "neg" : ""}`}>{fmt2(spend.remaining)}</td>
          </>
        ) : (
          <>
            <td className="num">—</td>
            <td className="num">—</td>
          </>
        )}
      </tr>
    );
  };

  const computedUsedTotal =
    (lookupComputedSpend(expenseSummary, "debt")?.spent ?? 0) +
    (lookupComputedSpend(expenseSummary, "insurance")?.spent ?? 0) +
    (lookupComputedSpend(expenseSummary, "ilp")?.spent ?? 0) +
    (lookupComputedSpend(expenseSummary, "bnpl")?.spent ?? 0);

  const categoryUsedTotal = allocatedRows.reduce((sum, row) => {
    const spend = lookupCategorySpend(expenseSummary, row.b);
    return sum + (spend?.spent ?? 0);
  }, 0);

  const tableAmountTotal = debt + insurancePrem + ilpPrem + bnpl + savingsPrem + alloc;
  const tableUsedTotal = computedUsedTotal + categoryUsedTotal;
  const tableRemainingTotal = tableAmountTotal - tableUsedTotal;

  const startBudgetEdit = () => {
    setBudgetDraft(
      structuredClone(viewBudget).map((b: BudgetItem) => {
        const floor = b.id ? floors.get(b.id) ?? 0 : 0;
        // A saved amount under its floor was saved with the floor bypassed: keep it that way.
        return floor > b.amt ? { ...b, ignoreFloor: true } : b;
      })
    );
    setSaveError("");
    setEditingAllocation(true);
    console.info("[TabBudgetSavings] allocation edit on");
  };

  const saveBudget = async () => {
    setBudgetSaving(true);
    setSaveError("");
    try {
      if (appData?.configured) {
        await appData.saveBudgetMonth(viewYm, budgetDraft);
      } else {
        setState((prev) => ({
          ...prev,
          budgetMonths: { ...(prev.budgetMonths ?? {}), [viewYm]: budgetDraft },
        }));
      }
      setEditingAllocation(false);
      console.info("[TabBudgetSavings] budget saved", { viewYm, lines: budgetDraft.length });
    } catch (e) {
      console.error("[TabBudgetSavings] budget save failed", e);
      setSaveError(e instanceof Error ? e.message : "Failed to save budget");
    } finally {
      setBudgetSaving(false);
    }
  };

  const updateBudget = (i: number, patchItem: Partial<BudgetItem>) => {
    setBudgetDraft((prev) =>
      prev.map((b, j) => (j === i ? { ...b, ...patchItem } : b))
    );
    console.info("[TabBudgetSavings] updated budget draft line", i, patchItem);
  };

  const toggleIgnoreFloor = (i: number, on: boolean, floor: number) => {
    setBudgetDraft((prev) =>
      prev.map((b, j) =>
        j !== i ? b : on ? { ...b, ignoreFloor: true } : { ...b, ignoreFloor: false, amt: Math.max(b.amt, floor) }
      )
    );
    console.info("[TabBudgetSavings] recurring floor bypass", { line: i, on });
  };

  const addBudgetLine = () => {
    setBudgetDraft((prev) => [
      ...prev,
      { cat: "New category", amt: 0, type: "spend" },
    ]);
    console.info("[TabBudgetSavings] added budget draft line");
  };

  const removeBudgetLine = (i: number) => {
    setBudgetDraft((prev) => prev.filter((_, j) => j !== i));
    console.info("[TabBudgetSavings] removed budget draft line", i);
  };

  const cancelBudgetEdit = () => {
    setEditingAllocation(false);
    setBudgetDraft(viewBudget);
    setSaveError("");
  };

  const initBudgetTemplate = () => {
    if (!canEdit) return;
    const template = defaultBudgetTemplate();
    setBudgetDraft(template);
    if (!editingAllocation) {
      void (async () => {
        try {
          if (appData?.configured) {
            await appData.saveBudgetMonth(viewYm, template);
          } else {
            setState((prev) => ({
              ...prev,
              budgetMonths: { ...(prev.budgetMonths ?? {}), [viewYm]: template },
            }));
          }
        } catch (e) {
          console.error("[TabBudgetSavings] template save failed", e);
          setSaveError(e instanceof Error ? e.message : "Failed to save budget");
        }
      })();
    }
    console.info("[TabBudgetSavings] initialized budget template");
  };

  let verdict = "";
  if (Math.abs(left) > 20) {
    verdict =
      left < 0
        ? `Over-allocated by ${fmt2(-left)}. Trim a category.`
        : `${fmt2(left)} remaining — assign to saving or investing.`;
  } else {
    verdict = "Balanced plan. ";
  }
  if (savingsPrem > 0) {
    verdict += ` Savings goals need ${fmt(savingsPrem)}/month (by target dates on Savings tab).`;
  }
  verdict += ` Directing ${invPct.toFixed(0)}% of take-home to investing via budget lines and ILP premiums.`;

  // Same per-category colours as the Dashboard and Past Cashflow charts.
  const categoryColor = buildCategoryColors(S.budgetCategoryOrder);
  const allocationChartRows = [
    { label: COMPUTED_DEBT_LABEL, amount: debt, color: categoryColor(null, COMPUTED_DEBT_LABEL) },
    {
      label: COMPUTED_INSURANCE_LABEL,
      amount: insurancePrem,
      color: categoryColor(null, COMPUTED_INSURANCE_LABEL),
    },
    { label: COMPUTED_ILP_LABEL, amount: ilpPrem, color: categoryColor(null, COMPUTED_ILP_LABEL) },
    { label: COMPUTED_BNPL_LABEL, amount: bnpl, color: categoryColor(null, COMPUTED_BNPL_LABEL) },
    {
      label: COMPUTED_SAVINGS_LABEL,
      amount: savingsPrem,
      color: categoryColor(null, COMPUTED_SAVINGS_LABEL),
    },
    ...budgetLines.map((b) => ({
      label: b.cat?.trim() || "Unnamed",
      amount: Number(b.amt ?? 0),
      color: categoryColor(b.id, b.cat),
    })),
  ].filter((row) => row.amount > 0);

  const inherited = !!resolved.sourceYm && !resolved.isOwn;
  const sourceLabel = resolved.sourceYm ? formatMonthLabel(resolved.sourceYm) : "";
  const monthLabel = formatMonthLabel(viewYm);
  let statusNote = "";
  if (resolved.sourceYm) {
    if (monthStatus === "past") {
      statusNote = inherited ? `Showing the ${sourceLabel} budget, which applied to this month.` : "";
    } else if (inherited) {
      statusNote = `Using the ${sourceLabel} budget. Edit to set a budget for ${monthLabel}.`;
    } else if (monthStatus === "next") {
      statusNote = `Customised for ${monthLabel}. Later changes to this month's budget will not carry over.`;
    }
  }

  const allocationChart = allocationChartRows.length > 0 && (
    <ChartBox
      type="doughnut"
      data={{
        labels: allocationChartRows.map((row) => row.label),
        datasets: [{
          data: allocationChartRows.map((row) => row.amount),
          backgroundColor: allocationChartRows.map((row) => row.color),
          borderColor: "#fffdf6",
          borderWidth: 2,
        }],
      }}
      options={{
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { position: "right", labels: { boxWidth: 9, font: { size: 9.5 } } },
        },
      }}
      height={220}
    />
  );

  return (
    <section className="panel on">
      <div className="cal-nav cal-nav--in-card" style={{ marginBottom: 16 }}>
        <button
          type="button"
          className="btn ghost sm"
          aria-label="Previous month"
          disabled={editingAllocation}
          title={editingAllocation ? "Save or cancel your changes first" : undefined}
          onClick={() => setViewYm((v) => addMonthsYm(v, -1))}
        >
          Prev
        </button>
        <h2 aria-live="polite">{formatMonthLabel(viewYm)}</h2>
        <button
          type="button"
          className="btn ghost sm"
          aria-label="Next month"
          disabled={editingAllocation || viewYm >= maxYm}
          title={editingAllocation ? "Save or cancel your changes first" : undefined}
          onClick={() => setViewYm((v) => addMonthsYm(v, 1))}
        >
          Next
        </button>
        {viewYm !== todayYm ? (
          <button
            type="button"
            className="btn ghost sm"
            disabled={editingAllocation}
            title={editingAllocation ? "Save or cancel your changes first" : undefined}
            onClick={() => setViewYm(todayYm)}
          >
            This month
          </button>
        ) : null}
      </div>

      <div
        style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", marginBottom: 12 }}
      >
        <span
          className={`tag ${
            monthStatus === "current" ? "t-live" : monthStatus === "next" ? "t-soon" : "t-end"
          }`}
        >
          {monthStatus === "current"
            ? "Current month"
            : monthStatus === "next"
              ? "Next month"
              : "Past month · read-only"}
        </span>
        {statusNote ? <span className="note">{statusNote}</span> : null}
      </div>

      {supportFailed.summary || floorsUnavailable ? (
        <LoadErrorCallout
          title="Couldn’t load some of the data behind this budget."
          onRetry={() => {
            void loadExpenseSummary();
            void loadSubscriptions();
            void loadInvestments();
          }}
        >
          {floorsUnavailable
            ? "Editing is turned off until your recurring payments load, so you can't budget below them by mistake."
            : "Spending totals below may be missing."}
        </LoadErrorCallout>
      ) : null}
      <div className="callout tip">
        <span className="ico">Tip</span>
        {canEdit ? (
          <>
            Click <b>Edit</b> to change categories. Savings accounts and goals live on{" "}
            <b>Savings &amp; Goals</b>. Loans, insurance, and ILP premiums are auto from{" "}
            <b>Debts &amp; Loans</b>, <b>Insurance</b>, and <b>Investment</b>.
          </>
        ) : (
          <>
            Past months are read-only. You can edit the current month and next month. Loans,
            insurance, and ILP premiums are auto from <b>Debts &amp; Loans</b>, <b>Insurance</b>, and{" "}
            <b>Investment</b>.
          </>
        )}
      </div>

      <div className="grid g3">
        <div className="stat accent">
          <div className="lbl">Monthly take-home</div>
          <div className="val">{fmt(income)}</div>
        </div>
        <div className="stat">
          <div className="lbl">Your categories</div>
          <div className="val">{fmt(alloc)}</div>
        </div>
        <div className={`stat ${left < -20 ? "warn" : ""}`}>
          <div className="lbl">{balanceLbl}</div>
          <div className={`val ${left < -1 ? "neg" : ""}`}>{fmt2(Math.abs(left))}</div>
          <div className="note">
            {left < -1
              ? "Spending exceeds take-home — trim a category"
              : "After auto deductions in table"}
          </div>
        </div>
      </div>

      <div className="section-head">
        <h2>Monthly salary allocation</h2>
      </div>

      <div className="callout tip">
        Take-home: <b>{fmt(income)}</b>. <b>Remaining</b> (or over-allocated) = take-home − your
        categories − loans ({fmt(debt)}) − insurance ({fmt(insurancePrem)}) − ILP (
        {fmt(ilpPrem)}) − Buy Now Pay Later ({fmt(bnpl)}) − savings ({fmt(savingsPrem)}).
      </div>

      {viewBudget.length === 0 && !editingAllocation ? (
        <div className="card">
          <div className="table-scroll category-budget-table-scroll">
          <table>
            <thead>
              <tr>
                <th>Category</th>
                <th>Type</th>
                <th className="num">Amount / month</th>
              </tr>
            </thead>
            <tbody>
              <tr className="computed-row">
                <td>{COMPUTED_DEBT_LABEL}</td>
                <td>
                  <span className="tag t-soon">auto</span>
                </td>
                <td className="num">{fmt2(debt)}</td>
              </tr>
              <tr className="computed-row">
                <td>{COMPUTED_INSURANCE_LABEL}</td>
                <td>
                  <span className="tag t-soon">auto</span>
                </td>
                <td className="num">{fmt2(insurancePrem)}</td>
              </tr>
              <tr className="computed-row">
                <td>{COMPUTED_ILP_LABEL}</td>
                <td>{renderAutoTags("ilp")}</td>
                <td className="num">{fmt2(ilpPrem)}</td>
              </tr>
              {bnpl > 0 ? (
                <tr className="computed-row">
                  <td>{COMPUTED_BNPL_LABEL}</td>
                  <td>
                    <span className="tag t-soon">auto</span>
                  </td>
                  <td className="num">{fmt2(bnpl)}</td>
                </tr>
              ) : null}
              <tr className="computed-row">
                <td>{COMPUTED_SAVINGS_LABEL}</td>
                <td>
                  <span className="tag t-soon">auto</span>
                </td>
                <td className="num">{fmt2(savingsPrem)}</td>
              </tr>
            </tbody>
          </table>
          </div>
          <p style={{ color: "var(--muted)", fontStyle: "italic", margin: "12px 0" }}>
            {canEdit ? "No editable categories yet." : "No budget categories were set for this month."}
          </p>
          {canEdit ? (
            <button type="button" className="btn ghost sm" onClick={initBudgetTemplate}>
              Set up default categories
            </button>
          ) : null}
        </div>
      ) : editingAllocation ? (
        <div className="budget-stack">
          <div className="card">
            {allocationChart}
            <div className="subtext" style={{ marginTop: 12 }}>{verdict}</div>
          </div>
          <div className="card">
            <div className="section-head" style={{ marginBottom: 12 }}>
              <h3 style={{ margin: 0, fontSize: "1rem" }}>Categories</h3>
              <button
                type="button"
                className="btn sm"
                disabled={budgetSaving}
                onClick={() => void saveBudget()}
              >
                {budgetSaving ? "Saving…" : "Save"}
              </button>
              <button
                type="button"
                className="btn ghost sm"
                disabled={budgetSaving}
                onClick={cancelBudgetEdit}
              >
                Cancel
              </button>
            </div>
            {saveError ? <p className="note">{saveError}</p> : null}
            {activeBudget.length === 0 ? (
              <button
                type="button"
                className="btn ghost sm"
                onClick={initBudgetTemplate}
                style={{ marginBottom: 12 }}
              >
                Set up default categories
              </button>
            ) : null}
            <div className="table-scroll">
              <div className="editrow budget-line computed-line">
                <span>{COMPUTED_DEBT_LABEL}</span>
                <span className="tag t-soon">auto</span>
                <span className="num">{fmt2(debt)}</span>
                <span></span>
              </div>
            </div>
            <div className="table-scroll">
              <div className="editrow budget-line computed-line">
                <span>{COMPUTED_INSURANCE_LABEL}</span>
                <span className="tag t-soon">auto</span>
                <span className="num">{fmt2(insurancePrem)}</span>
                <span></span>
              </div>
            </div>
            <div className="table-scroll">
              <div className="editrow budget-line computed-line">
                <span>{COMPUTED_ILP_LABEL}</span>
                <span>{renderAutoTags("ilp")}</span>
                <span className="num">{fmt2(ilpPrem)}</span>
                <span></span>
              </div>
            </div>
            {bnpl > 0 ? (
              <div className="table-scroll">
                <div className="editrow budget-line computed-line">
                  <span>{COMPUTED_BNPL_LABEL}</span>
                  <span className="tag t-soon">auto</span>
                  <span className="num">{fmt2(bnpl)}</span>
                  <span></span>
                </div>
              </div>
            ) : null}
            <div className="table-scroll">
              <div className="editrow budget-line computed-line">
                <span>{COMPUTED_SAVINGS_LABEL}</span>
                <span className="tag t-soon">auto</span>
                <span className="num">{fmt2(savingsPrem)}</span>
                <span></span>
              </div>
            </div>
            {editBudgetRows.map(renderBudgetEditItem)}
            <div className="toolbar">
              <button type="button" className="btn ghost sm" onClick={addBudgetLine}>
                + Add category
              </button>
            </div>
            <div className="minirow tot" style={{ marginTop: 12 }}>
              <span className="k">Your categories</span>
              <span className="v">{fmt2(alloc)}</span>
            </div>
            <div className="minirow" style={{ border: "none" }}>
              <span className="k">{balanceLbl}</span>
              <span className={`v ${left < -1 ? "neg" : ""}`}>{fmt2(Math.abs(left))}</span>
            </div>
          </div>
        </div>
      ) : (
        <div className="budget-stack">
          <div className="card">
            {allocationChart}
            <div className="subtext" style={{ marginTop: 12 }}>{verdict}</div>
          </div>
          <div className="card">
            <div className="section-head" style={{ marginBottom: 12 }}>
              <h3 style={{ margin: 0, fontSize: "1rem" }}>Categories</h3>
              {canEdit ? (
                <button
                  type="button"
                  className="btn ghost sm"
                  onClick={startBudgetEdit}
                >
                  Edit
                </button>
              ) : null}
            </div>
            <div className="table-scroll category-budget-table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Category</th>
                  <th>Type</th>
                  <th>Amount / month</th>
                  <th>Used (month)</th>
                  <th>Remaining</th>
                </tr>
              </thead>
              <tbody>
                {renderComputedViewRow("debt", COMPUTED_DEBT_LABEL, debt)}
                {renderComputedViewRow("insurance", COMPUTED_INSURANCE_LABEL, insurancePrem)}
                {renderComputedViewRow("ilp", COMPUTED_ILP_LABEL, ilpPrem)}
                {bnpl > 0 || (lookupComputedSpend(expenseSummary, "bnpl")?.spent ?? 0) > 0
                  ? renderComputedViewRow("bnpl", COMPUTED_BNPL_LABEL, bnpl)
                  : null}
                {renderComputedAllocationRow(
                  "computed-savings",
                  COMPUTED_SAVINGS_LABEL,
                  savingsPrem
                )}
                {allocatedRows.map(renderBudgetViewRow)}
                {zeroRows.length > 0 ? (
                  <tr>
                    <td colSpan={5}>
                      <details className="budget-zero-section">
                        <summary>$0 budget · {zeroRows.length} categories</summary>
                        <table>
                          <tbody>{zeroRows.map(renderBudgetViewRow)}</tbody>
                        </table>
                      </details>
                    </td>
                  </tr>
                ) : null}
              </tbody>
              <tfoot>
                <tr>
                  <td>Total</td>
                  <td>
                    <span className="tag t-live">sum</span>
                  </td>
                  <td className="num">{fmt2(tableAmountTotal)}</td>
                  <td className="num">{fmt2(tableUsedTotal)}</td>
                  <td className={`num ${tableRemainingTotal < 0 ? "neg" : ""}`}>
                    {fmt2(tableRemainingTotal)}
                  </td>
                </tr>
                <tr>
                  <td>{balanceLbl}</td>
                  <td>
                    <span className={`tag ${left < -1 ? "t-end" : "t-live"}`}>
                      {left < -1 ? "over" : "left"}
                    </span>
                  </td>
                  <td className={`num ${left < -1 ? "neg" : ""}`}>{fmt2(Math.abs(left))}</td>
                  <td className="num">—</td>
                  <td className="num">—</td>
                </tr>
              </tfoot>
            </table>
            </div>
          </div>
        </div>
      )}

      <h2>Allocation projection</h2>
      <p className="note">Based on the {monthLabel} budget.</p>
      <div className="card">
        <div className="ctrl">
          <label>
            Return %{" "}
            <DecimalInput value={budRet} onChange={setBudRet} />
          </label>
          <label>
            Years{" "}
            <DecimalInput value={budYrs} min={3} max={30} onChange={setBudYrs} />
          </label>
        </div>
        <ChartBox
          type="bar"
          data={{
            labels: proj.labels,
            datasets: [
              { label: "Invested", data: proj.invSeries, backgroundColor: FLOW_COLORS.investments, stack: "a" },
              { label: "Cash", data: proj.cashSeries, backgroundColor: FLOW_COLORS.cash, stack: "a" },
              {
                label: "LNW",
                data: proj.nwSeries,
                type: "line",
                borderColor: FLOW_COLORS.line,
                borderWidth: 2.5,
                pointRadius: 3,
                tension: 0.25,
              },
            ],
          }}
          options={{
            responsive: true,
            maintainAspectRatio: false,
            plugins: { legend: { display: false } },
            scales: {
              x: { stacked: true, grid: { display: false } },
              y: {
                stacked: true,
                grid: { color: "#e6dfca" },
                ticks: { callback: (v) => "$" + (Number(v) / 1000).toFixed(0) + "k" },
              },
            },
          }}
        />
      </div>

      <div className="grid g3">
        <div className="stat">
          <div className="lbl">Invested pot — end</div>
          <div className="val">{fmt(proj.invPot)}</div>
        </div>
        <div className="stat">
          <div className="lbl">Cash savings — end</div>
          <div className="val">{fmt(proj.cashPot)}</div>
        </div>
        <div className="stat accent">
          <div className="lbl">Liquid net worth — end</div>
          <div className="val">{fmt(proj.invPot + proj.cashPot)}</div>
        </div>
      </div>

      <div className="callout tip" style={{ marginTop: 16 }}>
        <span className="ico">Savings</span>
        Track accounts, shared pools, and goals on the <b>Savings &amp; Goals</b> tab.
        {savingsPrem > 0
          ? ` Projections above assume ${fmt(savingsPrem)}/month from savings goals (by target dates).`
          : ""}
      </div>
    </section>
  );
}
