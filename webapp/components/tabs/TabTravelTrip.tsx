"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { ChartBox } from "@/components/ChartBox";
import { DecimalTextInput } from "@/components/DecimalInput";
import { InlineConfirm } from "@/components/InlineConfirm";
import { Snackbar } from "@/components/Snackbar";
import {
  buildSplitPayload,
  TravelExpenseSplitFields,
} from "@/components/travel/TravelExpenseSplitFields";
import { TravelCompanionsModal } from "@/components/travel/TravelCompanionsModal";
import { TravelItineraryCard } from "@/components/travel/TravelItineraryCard";
import { TravelExpenseActionModal } from "@/components/travel/TravelExpenseActionModal";
import { TravelSettlementModal } from "@/components/travel/TravelSettlementModal";
import { useFinancialAccounts } from "@/hooks/useFinancialAccounts";
import { useSnackbar } from "@/hooks/useSnackbar";
import { fmt2 } from "@/lib/finance/helpers";
import { fetchJson } from "@/lib/fetch-json";
import { dispatchDomainEvent } from "@/lib/events/domain-events";
import { reimbursementStatus } from "@/lib/transactions/reimburse-totals";
import { countryFlag } from "@/lib/travel/country-flag";
import { myReimbursedShare } from "@/lib/travel/split";
import { formatTravelSpentAtTable } from "@/lib/travel/expense-input";
import { sgtNowInputDateTime } from "@/lib/time/sgt";
import type {
  CompanionBalanceRow,
  TravelCompanion,
  TravelExpenseRow,
  TravelTrip,
  TravelTripBudget,
} from "@/lib/travel/types";
import { errorMessage } from "@/lib/ui/notify";
import { ErrorState } from "@/components/ui/States";

const PIE_PALETTE = [
  "#5b8def",
  "#5dbb84",
  "#f0b35a",
  "#e67a7a",
  "#8a7be2",
  "#64c2d1",
  "#b9a27a",
  "#7fc17f",
  "#f28fb2",
  "#9aa6b2",
];

type Props = { tripId: string; enabled: boolean };

type BudgetDraft = {
  id?: string;
  subCategory: string;
  budgetAmount: number;
};

export function TabTravelTrip({ tripId, enabled }: Props) {
  const router = useRouter();
  const [trip, setTrip] = useState<TravelTrip | null>(null);
  const [budgets, setBudgets] = useState<TravelTripBudget[]>([]);
  const [expenses, setExpenses] = useState<TravelExpenseRow[]>([]);
  const [draft, setDraft] = useState<BudgetDraft[]>([]);
  const [loading, setLoading] = useState(false);
  const [savingBudget, setSavingBudget] = useState(false);
  const [editingBudget, setEditingBudget] = useState(false);
  const [msg, setMsg] = useState("");

  const { accounts } = useFinancialAccounts();
  const [subCategory, setSubCategory] = useState("");
  const [amount, setAmount] = useState("");
  const [spentAt, setSpentAt] = useState(() => sgtNowInputDateTime());
  const [note, setNote] = useState("");
  const [financialAccountId, setFinancialAccountId] = useState("");
  const [companions, setCompanions] = useState<TravelCompanion[]>([]);
  const [balances, setBalances] = useState<CompanionBalanceRow[]>([]);
  const [totalPending, setTotalPending] = useState(0);
  const [companionsOpen, setCompanionsOpen] = useState(false);
  const [settlementRow, setSettlementRow] = useState<CompanionBalanceRow | null>(null);
  const [splitEnabled, setSplitEnabled] = useState(false);
  const [paidByCompanionId, setPaidByCompanionId] = useState<string | null>(null);
  const [myShare, setMyShare] = useState("");
  const [companionShares, setCompanionShares] = useState<Record<string, string>>({});
  const [selectedCompanionIds, setSelectedCompanionIds] = useState<string[]>([]);
  const [savingExpense, setSavingExpense] = useState(false);
  const [selectedExpense, setSelectedExpense] = useState<TravelExpenseRow | null>(null);
  const snackbar = useSnackbar();
  const [deleting, setDeleting] = useState(false);
  const [confirmDeleteTrip, setConfirmDeleteTrip] = useState(false);
  const [editingTrip, setEditingTrip] = useState(false);
  const [savingTrip, setSavingTrip] = useState(false);
  const [tripDraft, setTripDraft] = useState({
    name: "",
    country: "",
    startDate: "",
    endDate: "",
  });

  const [loadError, setLoadError] = useState("");

  const load = async () => {
    setLoading(true);
    setLoadError("");
    try {
      await loadTrip();
    } catch (e) {
      console.error("[TabTravelTrip] load failed", e);
      setLoadError(errorMessage(e, "Failed to load trip"));
    } finally {
      setLoading(false);
    }
  };

  const loadTrip = async () => {
    const [tripRes, budgetRes, expenseRes, companionRes, balanceRes] = await Promise.all([
      fetchJson<{ item?: TravelTrip; error?: string }>(`/api/travel/trips/${tripId}`, {
        credentials: "include",
      }),
      fetchJson<{ items?: TravelTripBudget[]; error?: string }>(
        `/api/travel/trips/${tripId}/budgets`,
        { credentials: "include" }
      ),
      fetchJson<{ items?: TravelExpenseRow[]; error?: string }>(
        `/api/travel/trips/${tripId}/expenses`,
        { credentials: "include" }
      ),
      fetchJson<{ items?: TravelCompanion[]; error?: string }>(
        `/api/travel/trips/${tripId}/companions`,
        { credentials: "include" }
      ),
      fetchJson<{ items?: CompanionBalanceRow[]; totalPending?: number; error?: string }>(
        `/api/travel/trips/${tripId}/balances`,
        { credentials: "include" }
      ),
    ]);
    // A section that failed must not look like an empty one: say so, with Retry.
    const failed = [
      !tripRes.res.ok && "the trip",
      !budgetRes.res.ok && "budgets",
      !expenseRes.res.ok && "expenses",
      !companionRes.res.ok && "people",
      !balanceRes.res.ok && "balances",
    ].filter(Boolean);
    if (failed.length > 0) {
      setLoadError(
        (!tripRes.res.ok && tripRes.data.error) || `Couldn't load ${failed.join(", ")}.`
      );
    }
    if (!tripRes.res.ok) {
      setTrip(null);
    } else {
      const item = tripRes.data.item ?? null;
      setTrip(item);
      if (!editingTrip && item) {
        setTripDraft({
          name: item.name,
          country: item.country,
          startDate: item.startDate,
          endDate: item.endDate,
        });
      }
    }
    if (budgetRes.res.ok) {
      const next = budgetRes.data.items ?? [];
      setBudgets(next);
      setDraft(next.map((b) => ({ id: b.id, subCategory: b.subCategory, budgetAmount: b.budgetAmount })));
      if (!subCategory && next.length > 0) setSubCategory(next[0]!.subCategory);
    }
    if (expenseRes.res.ok) {
      setExpenses(expenseRes.data.items ?? []);
    }
    if (companionRes.res.ok) {
      setCompanions(companionRes.data.items ?? []);
    }
    if (balanceRes.res.ok) {
      setBalances(balanceRes.data.items ?? []);
      setTotalPending(balanceRes.data.totalPending ?? 0);
    }
  };

  const resetSplitForm = () => {
    setSplitEnabled(false);
    setPaidByCompanionId(null);
    setMyShare("");
    setCompanionShares({});
    setSelectedCompanionIds([]);
  };

  const onSplitEnabledChange = (enabled: boolean) => {
    setSplitEnabled(enabled);
    if (!enabled) {
      setPaidByCompanionId(null);
      setMyShare("");
      setCompanionShares({});
      setSelectedCompanionIds([]);
    }
  };

  useEffect(() => {
    resetSplitForm();
  }, [tripId]);

  useEffect(() => {
    if (!enabled) return;
    void load();
    // editingTrip deliberately excluded: entering/canceling/saving the edit
    // form never needs a refetch (see saveTripMeta and the Cancel handler,
    // both of which update trip/tripDraft directly from data already in hand).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, tripId]);

  const saveTripMeta = async () => {
    if (!trip) return;
    const name = tripDraft.name.trim();
    const country = tripDraft.country.trim();
    const startDate = tripDraft.startDate;
    const endDate = tripDraft.endDate;
    if (!name || !country || !startDate || !endDate) {
      setMsg("Name, country, start date, and end date are required");
      return;
    }
    if (startDate > endDate) {
      setMsg("Start date must be on or before end date");
      return;
    }

    setSavingTrip(true);
    setMsg("");
    try {
      const { res, data } = await fetchJson<{ item?: TravelTrip; error?: string }>(
        `/api/travel/trips/${tripId}`,
        {
          method: "PUT",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name,
            country,
            startDate,
            endDate,
          }),
        }
      );
      if (!res.ok || !data.item) {
        setMsg(data.error ?? "Failed to save trip");
        return;
      }

      setTrip(data.item);
      setTripDraft({
        name: data.item.name,
        country: data.item.country,
        startDate: data.item.startDate,
        endDate: data.item.endDate,
      });
      setEditingTrip(false);
    } catch (e) {
      console.error("[TabTravelTrip] save trip failed", e);
      setMsg(errorMessage(e, "Failed to save trip"));
      return;
    } finally {
      setSavingTrip(false);
    }
    await load();
  };

  const saveBudgets = async () => {
    setSavingBudget(true);
    setMsg("");
    const payload = draft
      .map((d) => ({
        id: d.id,
        subCategory: d.subCategory.trim(),
        budgetAmount: d.budgetAmount,
      }))
      .filter((d) => d.subCategory.length > 0);
    try {
      const { res, data } = await fetchJson<{ items?: TravelTripBudget[]; error?: string }>(
        `/api/travel/trips/${tripId}/budgets`,
        {
          method: "PUT",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ items: payload }),
        }
      );
      if (!res.ok) {
        setMsg(data.error ?? "Failed to save budgets");
        return;
      }
      const next = data.items ?? [];
      setBudgets(next);
      setDraft(next.map((b) => ({ id: b.id, subCategory: b.subCategory, budgetAmount: b.budgetAmount })));
      if (!subCategory && next.length > 0) setSubCategory(next[0]!.subCategory);
      setEditingBudget(false);
    } catch (e) {
      console.error("[TabTravelTrip] save budgets failed", e);
      setMsg(errorMessage(e, "Failed to save budgets"));
    } finally {
      setSavingBudget(false);
    }
  };

  const addExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    const amt = parseFloat(amount);
    if (!(amt > 0) || !spentAt || !subCategory.trim()) {
      setMsg("Choose subcategory, date, and amount");
      return;
    }
    const split = buildSplitPayload(
      splitEnabled,
      amt,
      paidByCompanionId,
      myShare,
      companionShares,
      selectedCompanionIds
    );
    if (splitEnabled && split) {
      const sum = split.shares.reduce((s, x) => s + x.shareAmount, 0);
      if (Math.abs(sum - amt) > 0.005) {
        setMsg("Split shares must equal the expense amount");
        return;
      }
    }

    setSavingExpense(true);
    setMsg("");
    try {
      const { res, data } = await fetchJson<{ error?: string }>(
        `/api/travel/trips/${tripId}/expenses`,
        {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            amount: amt,
            spentAt,
            subCategory,
            note,
            financialAccountId: paidByCompanionId ? undefined : financialAccountId || undefined,
            split,
          }),
        }
      );
      if (!res.ok) {
        setMsg(data.error ?? "Failed to add expense");
        return;
      }
      setAmount("");
      setNote("");
      resetSplitForm();
      dispatchDomainEvent(["expense:changed", "accounts:changed"]);
    } catch (e) {
      console.error("[TabTravelTrip] add expense failed", e);
      setMsg(errorMessage(e, "Failed to add expense"));
      return;
    } finally {
      setSavingExpense(false);
    }
    await load();
  };

  const budgetSubCategories = useMemo(
    () => budgets.map((b) => b.subCategory),
    [budgets]
  );

  const spentBySub = useMemo(() => {
    const out = new Map<string, number>();
    for (const e of expenses) {
      out.set(e.subCategory, (out.get(e.subCategory) ?? 0) + e.budgetAmount);
    }
    return out;
  }, [expenses]);

  const reimbursedBySub = useMemo(() => {
    const out = new Map<string, number>();
    for (const e of expenses) {
      if (!(e.reimbursedAmount > 0)) continue;
      const reimbursedShare = myReimbursedShare(e.amount, e.budgetAmount, e.reimbursedAmount);
      out.set(e.subCategory, (out.get(e.subCategory) ?? 0) + reimbursedShare);
    }
    return out;
  }, [expenses]);

  const totals = useMemo(() => {
    const rows = editingBudget ? draft : budgets;
    let budgetTotal = 0;
    let spentTotal = 0;
    let reimbursedTotal = 0;
    for (const row of rows) {
      const budgetAmount = Number(row.budgetAmount ?? 0);
      const spent = Number(spentBySub.get(row.subCategory) ?? 0);
      const reimbursed = Number(reimbursedBySub.get(row.subCategory) ?? 0);
      budgetTotal += budgetAmount;
      spentTotal += spent;
      reimbursedTotal += reimbursed;
    }
    return {
      budget: budgetTotal,
      spent: spentTotal,
      reimbursed: reimbursedTotal,
      remaining: budgetTotal - spentTotal + reimbursedTotal,
    };
  }, [editingBudget, draft, budgets, spentBySub, reimbursedBySub]);

  const budgetPie = useMemo(() => {
    const rows = (editingBudget ? draft : budgets).filter(
      (row) => row.subCategory.trim().length > 0 && Number(row.budgetAmount ?? 0) > 0
    );
    if (rows.length === 0) return null;
    const labels = rows.map((row) => row.subCategory.trim());
    const values = rows.map((row) => Number(row.budgetAmount ?? 0));
    const colors = rows.map((_, i) => PIE_PALETTE[i % PIE_PALETTE.length]);
    return { labels, values, colors };
  }, [editingBudget, draft, budgets]);

  const spentPie = useMemo(() => {
    const rows = [...spentBySub.entries()].filter(([, spent]) => spent > 0);
    if (rows.length === 0) return null;
    const labels = rows.map(([sub]) => sub);
    const values = rows.map(([, spent]) => spent);
    const colors = rows.map((_, i) => PIE_PALETTE[i % PIE_PALETTE.length]);
    return { labels, values, colors };
  }, [spentBySub]);

  const onDeleteTrip = async () => {
    if (!trip) return;
    setConfirmDeleteTrip(false);
    setDeleting(true);
    setMsg("");
    try {
      const { res, data } = await fetchJson<{ error?: string }>(`/api/travel/trips/${tripId}`, {
        method: "DELETE",
        credentials: "include",
      });
      if (!res.ok) {
        setDeleting(false);
        setMsg(data.error ?? "Failed to delete trip");
        return;
      }
      router.push("/travel");
    } catch (e) {
      console.error("[TabTravelTrip] delete trip failed", e);
      setDeleting(false);
      setMsg(errorMessage(e, "Failed to delete trip"));
    }
  };

  if (!enabled) {
    return (
      <section className="panel on">
        <p className="note">Sign in to view this trip.</p>
      </section>
    );
  }

  return (
    <section className="panel on">
      <div className="section-head">
        <h2>{trip ? `${countryFlag(trip.country)} ${trip.name} (${trip.country})` : "Trip"}</h2>
        <div className="toolbar" style={{ marginTop: 0 }}>
          <Link href="/travel" className="btn ghost sm">
            Back to Travel
          </Link>
          <button
            type="button"
            className="btn ghost sm"
            onClick={() => setCompanionsOpen(true)}
          >
            People{companions.length > 0 ? ` (${companions.length})` : ""}
          </button>
          {editingTrip ? (
            <>
              <button
                type="button"
                className="btn ghost sm"
                disabled={savingTrip}
                onClick={() => {
                  if (trip) {
                    setTripDraft({
                      name: trip.name,
                      country: trip.country,
                      startDate: trip.startDate,
                      endDate: trip.endDate,
                    });
                  }
                  setEditingTrip(false);
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn sm"
                disabled={savingTrip}
                onClick={() => void saveTripMeta()}
              >
                {savingTrip ? "Saving…" : "Save"}
              </button>
            </>
          ) : (
            <button type="button" className="btn ghost sm" onClick={() => setEditingTrip(true)}>
              Edit travel
            </button>
          )}
        </div>
      </div>

      {loading ? <p className="note">Loading…</p> : null}
      {!loading && loadError ? (
        <ErrorState message={loadError} onRetry={() => void load()} />
      ) : null}
      {editingTrip ? (
        <div className="card">
          <h3>Edit travel</h3>
          <div className="editrow trip-meta">
            <input
              type="text"
              placeholder="Trip name"
              value={tripDraft.name}
              onChange={(e) =>
                setTripDraft((prev) => ({
                  ...prev,
                  name: e.target.value,
                }))
              }
            />
            <input
              type="text"
              placeholder="Country"
              value={tripDraft.country}
              onChange={(e) =>
                setTripDraft((prev) => ({
                  ...prev,
                  country: e.target.value,
                }))
              }
            />
            <input
              type="date"
              value={tripDraft.startDate}
              onChange={(e) =>
                setTripDraft((prev) => ({
                  ...prev,
                  startDate: e.target.value,
                }))
              }
            />
            <input
              type="date"
              value={tripDraft.endDate}
              onChange={(e) =>
                setTripDraft((prev) => ({
                  ...prev,
                  endDate: e.target.value,
                }))
              }
            />
          </div>
        </div>
      ) : null}

      {trip ? <TravelItineraryCard key={trip.id} trip={trip} onSaved={setTrip} /> : null}

      {companions.length > 0 ? (
        <div className="card table-scroll travel-settlements-card">
          <div className="section-head">
            <h3>Bill splitting</h3>
            <span className="note">
              Pending reimbursement total: {fmt2(totalPending)}
            </span>
          </div>
          <table>
            <thead>
              <tr>
                <th>Name</th>
                <th className="num">Paid</th>
                <th className="num">Owes you</th>
                <th className="num">You owe</th>
                <th className="num">Received</th>
                <th className="num">You paid them</th>
                <th className="num">Pending</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {balances.map((row) => (
                <tr key={row.companionId}>
                  <td>{row.name}</td>
                  <td className="num">{fmt2(row.paid)}</td>
                  <td className="num">{fmt2(row.owesYou)}</td>
                  <td className="num">{fmt2(row.youOwe)}</td>
                  <td className="num">{fmt2(row.received)}</td>
                  <td className="num">{fmt2(row.youPaidThem)}</td>
                  <td
                    className={`num ${row.pendingReimbursement > 0 ? "pl-pos" : row.pendingReimbursement < 0 ? "pl-neg" : ""}`}
                  >
                    {fmt2(row.pendingReimbursement)}
                  </td>
                  <td>
                    <button
                      type="button"
                      className="btn ghost sm"
                      onClick={() => setSettlementRow(row)}
                    >
                      Record
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      <div className="holdings-charts">
        <div className="card" style={{ margin: 0 }}>
          <div className="section-head">
            <h3>Budget breakdown</h3>
            <span className="note">By subcategory</span>
          </div>
          {budgetPie ? (
            <ChartBox
              type="pie"
              height={280}
              data={{
                labels: budgetPie.labels,
                datasets: [
                  {
                    data: budgetPie.values,
                    backgroundColor: budgetPie.colors,
                    borderWidth: 2,
                    borderColor: "#faf7ef",
                  },
                ],
              }}
              options={{
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                  legend: { display: true, position: "bottom" },
                },
              }}
            />
          ) : (
            <p className="note">Add budget amounts to see chart.</p>
          )}
        </div>

        <div className="card" style={{ margin: 0 }}>
          <div className="section-head">
            <h3>Spending breakdown</h3>
            <span className="note">By subcategory</span>
          </div>
          {spentPie ? (
            <ChartBox
              type="pie"
              height={280}
              data={{
                labels: spentPie.labels,
                datasets: [
                  {
                    data: spentPie.values,
                    backgroundColor: spentPie.colors,
                    borderWidth: 2,
                    borderColor: "#faf7ef",
                  },
                ],
              }}
              options={{
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                  legend: { display: true, position: "bottom" },
                },
              }}
            />
          ) : (
            <p className="note">Add expenses to see chart.</p>
          )}
        </div>
      </div>

      <div className="card table-scroll">
        <div className="section-head">
          <h3>Budget</h3>
          {editingBudget ? (
            <div className="toolbar" style={{ marginTop: 0 }}>
              <button
                type="button"
                className="btn ghost sm"
                disabled={savingBudget}
                onClick={() => {
                  setDraft(
                    budgets.map((b) => ({
                      id: b.id,
                      subCategory: b.subCategory,
                      budgetAmount: b.budgetAmount,
                    }))
                  );
                  setEditingBudget(false);
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn sm"
                disabled={savingBudget}
                onClick={() => void saveBudgets()}
              >
                {savingBudget ? "Saving…" : "Save"}
              </button>
            </div>
          ) : (
            <button type="button" className="btn ghost sm" onClick={() => setEditingBudget(true)}>
              Edit
            </button>
          )}
        </div>
        <table>
          <thead>
            <tr>
              <th>Subcategory</th>
              <th className="num">Budget</th>
              <th className="num">Spent</th>
              <th className="num">Reimbursed</th>
              <th className="num">Remaining</th>
              {editingBudget ? <th style={{ width: 72 }}>Action</th> : null}
            </tr>
          </thead>
          <tbody>
            {(editingBudget ? draft : budgets).length === 0 ? (
              <tr>
                <td colSpan={editingBudget ? 6 : 5} className="note">
                  Add budget categories first.
                </td>
              </tr>
            ) : (
              (editingBudget ? draft : budgets).map((row, i) => {
                const sub = row.subCategory;
                const budgetAmount = row.budgetAmount;
                const spent = spentBySub.get(sub) ?? 0;
                const reimbursed = reimbursedBySub.get(sub) ?? 0;
                const remaining = budgetAmount - spent + reimbursed;
                const key = row.id ?? `draft-${i}`;
                return (
                  <tr key={key}>
                    <td>
                      {editingBudget ? (
                        <input
                          type="text"
                          value={sub}
                          onChange={(e) =>
                            setDraft((prev) =>
                              prev.map((r, idx) =>
                                idx === i ? { ...r, subCategory: e.target.value } : r
                              )
                            )
                          }
                          placeholder="Subcategory"
                        />
                      ) : (
                        sub
                      )}
                    </td>
                    <td className="num">
                      {editingBudget ? (
                        <DecimalTextInput
                          value={String(budgetAmount)}
                          onChange={(v) =>
                            setDraft((prev) =>
                              prev.map((r, idx) =>
                                idx === i
                                  ? { ...r, budgetAmount: Number(parseFloat(v) || 0) }
                                  : r
                              )
                            )
                          }
                        />
                      ) : (
                        fmt2(budgetAmount)
                      )}
                    </td>
                    <td className="num">{fmt2(spent)}</td>
                    <td className="num">{fmt2(reimbursed)}</td>
                    <td className={`num ${remaining < 0 ? "neg" : ""}`}>{fmt2(remaining)}</td>
                    {editingBudget ? (
                      <td>
                        <button
                          type="button"
                          className="btn del sm"
                          onClick={() =>
                            setDraft((prev) => prev.filter((_, idx) => idx !== i))
                          }
                        >
                          del
                        </button>
                      </td>
                    ) : null}
                  </tr>
                );
              })
            )}
          </tbody>
          <tfoot>
            <tr>
              <th>Total</th>
              <th className="num">{fmt2(totals.budget)}</th>
              <th className="num">{fmt2(totals.spent)}</th>
              <th className="num">{fmt2(totals.reimbursed)}</th>
              <th className={`num ${totals.remaining < 0 ? "neg" : ""}`}>
                {fmt2(totals.remaining)}
              </th>
              {editingBudget ? <th /> : null}
            </tr>
          </tfoot>
        </table>
        {editingBudget ? (
          <div className="toolbar" style={{ marginTop: 10 }}>
            <button
              type="button"
              className="btn ghost sm"
              onClick={() => setDraft((prev) => [...prev, { subCategory: "", budgetAmount: 0 }])}
            >
              + Add category
            </button>
          </div>
        ) : null}
      </div>

      <div className="card travel-expense-add-card">
        <h3>Add expense</h3>
        <form className="travel-expense-add" onSubmit={(e) => void addExpense(e)}>
          <div className="travel-expense-add-grid">
            <select
              value={subCategory}
              onChange={(e) => setSubCategory(e.target.value)}
              aria-label="Subcategory"
            >
              <option value="">Subcategory…</option>
              {budgets.map((b) => (
                <option key={b.id} value={b.subCategory}>
                  {b.subCategory}
                </option>
              ))}
            </select>
            <input
              type="datetime-local"
              value={spentAt}
              onChange={(e) => setSpentAt(e.target.value)}
              aria-label="Date and time"
            />
            <DecimalTextInput value={amount} onChange={setAmount} placeholder="Amount" />
            <input
              type="text"
              placeholder="Note (optional)"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              aria-label="Note"
            />
            {!paidByCompanionId ? (
              <select
                value={financialAccountId}
                onChange={(e) => setFinancialAccountId(e.target.value)}
                aria-label="Pay from account"
              >
                <option value="">Pay from…</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            ) : (
              <span className="note travel-expense-add-paid-note">Companion paid — no account</span>
            )}
          </div>

          <TravelExpenseSplitFields
            companions={companions}
            totalAmount={parseFloat(amount) || 0}
            splitEnabled={splitEnabled}
            onSplitEnabledChange={onSplitEnabledChange}
            paidByCompanionId={paidByCompanionId}
            onPaidByCompanionIdChange={setPaidByCompanionId}
            myShare={myShare}
            onMyShareChange={setMyShare}
            companionShares={companionShares}
            onCompanionShareChange={(id, v) =>
              setCompanionShares((prev) => ({ ...prev, [id]: v }))
            }
            selectedCompanionIds={selectedCompanionIds}
            onSelectedCompanionIdsChange={setSelectedCompanionIds}
          />

          <div className="travel-expense-add-actions">
            <button type="submit" className="btn sm" disabled={savingExpense}>
              {savingExpense ? "Adding…" : "Add expense"}
            </button>
          </div>
        </form>
      </div>

      <div className="card table-scroll">
        <h3>Expense history</h3>
        <table>
          <thead>
            <tr>
              <th>Date</th>
              <th>Time</th>
              <th>Subcategory</th>
              <th>Note</th>
              <th className="num">Amount</th>
              <th className="num">Your share</th>
            </tr>
          </thead>
          <tbody>
            {expenses.length === 0 ? (
              <tr>
                <td colSpan={6} className="note">
                  No expenses yet.
                </td>
              </tr>
            ) : (
              expenses.map((row) => {
                const when = formatTravelSpentAtTable(row.spentAt, row.spentTime);
                const splitLabel =
                  row.split && row.budgetAmount !== row.amount
                    ? "Split"
                    : row.split
                      ? "Split"
                      : null;
                return (
                  <tr
                    key={row.id}
                    style={{ cursor: "pointer" }}
                    onClick={() => setSelectedExpense(row)}
                  >
                    <td>{when.date}</td>
                    <td>{when.time || "—"}</td>
                    <td>
                      {row.subCategory}
                      {splitLabel ? (
                        <span className="tag t-soon" style={{ marginLeft: 6 }}>
                          {splitLabel}
                        </span>
                      ) : null}
                    </td>
                    <td>
                      {row.extraNote || "—"}
                      {row.reimbursedAmount > 0 ? (
                        <>
                          {" "}
                          <span
                            className={`tag ${
                              reimbursementStatus(row.amount, row.reimbursedAmount) === "full"
                                ? "t-ok"
                                : "t-soon"
                            }`}
                          >
                            {reimbursementStatus(row.amount, row.reimbursedAmount) === "full"
                              ? "Reimbursed"
                              : `Partial · ${fmt2(row.reimbursedAmount)} of ${fmt2(row.amount)}`}
                          </span>
                        </>
                      ) : null}
                    </td>
                    <td className="num">{fmt2(row.amount)}</td>
                    <td className="num">{fmt2(row.budgetAmount)}</td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {companionsOpen ? (
        <TravelCompanionsModal
          tripId={tripId}
          companions={companions}
          onClose={() => setCompanionsOpen(false)}
          onChanged={() => void load()}
        />
      ) : null}

      {settlementRow && trip ? (
        <TravelSettlementModal
          tripId={tripId}
          tripName={trip.name}
          row={settlementRow}
          onClose={() => setSettlementRow(null)}
          onSaved={() => void load()}
        />
      ) : null}

      {selectedExpense ? (
        <TravelExpenseActionModal
          tripId={tripId}
          expense={selectedExpense}
          companions={companions}
          subCategories={budgetSubCategories}
          onClose={() => setSelectedExpense(null)}
          onChanged={() => void load()}
          onSaved={(m) => {
            setSelectedExpense(null);
            snackbar.show(m);
            void load();
          }}
        />
      ) : null}
      <Snackbar
        message={snackbar.message}
        variant={snackbar.variant}
        durationMs={snackbar.durationMs}
        onDismiss={snackbar.dismiss}
      />

      {msg ? <p className="note">{msg}</p> : null}
      <div className="toolbar" style={{ justifyContent: "flex-end", marginTop: 16 }}>
        {confirmDeleteTrip && trip ? (
          <InlineConfirm
            prompt={`Delete "${trip.name}"? This will remove its budgets.`}
            confirmLabel="Delete travel"
            busy={deleting}
            onConfirm={() => void onDeleteTrip()}
            onCancel={() => setConfirmDeleteTrip(false)}
          />
        ) : (
          <button
            type="button"
            className="btn del sm"
            onClick={() => setConfirmDeleteTrip(true)}
            disabled={deleting || !trip}
          >
            Delete travel
          </button>
        )}
      </div>
    </section>
  );
}
