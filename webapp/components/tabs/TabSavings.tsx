"use client";

import { EmptyState } from "@/components/ui/States";
import { Tip } from "@/components/ui/Tip";
import { useEffect, useState } from "react";
import { deriveClientRequestId } from "@/lib/api/client-request-id";
import type { DashboardState } from "@/lib/types";
import type {
  SavingsBundle,
  SavingsGoal,
  SavingsPool,
  UserSavingsAccount,
} from "@/lib/savings/types";
import type { Fund } from "@/lib/funds/types";
import { goalsFromSavingsGoals, activeGoals, goalReached, goalsSummary, monthlySavingNeeded } from "@/lib/finance/goals";
import { fmt, fmt2 } from "@/lib/finance/helpers";
import { sgtTodayYmd } from "@/lib/time/sgt";
import { DecimalInput } from "@/components/DecimalInput";
import { SavingsLedgerModal } from "@/components/savings/SavingsLedgerModal";
import { GoalsProgressBar } from "@/components/savings/GoalsProgressBar";
import { SharedContributionsLedger } from "@/components/savings/SharedContributionsLedger";
import { Snackbar } from "@/components/Snackbar";
import { useSnackbar } from "@/hooks/useSnackbar";

type Props = {
  savings: SavingsBundle;
  configured: boolean;
  loading?: boolean;
  personalAccounts: UserSavingsAccount[];
  funds?: Fund[];
  savePools: (pools: SavingsPool[]) => Promise<void>;
  saveGoals: (goals: SavingsGoal[]) => Promise<void>;
  recordPoolTransaction: (
    poolId: string,
    payload: {
      amount: number;
      occurredAt?: string;
      kind?: "deposit" | "withdrawal" | "adjustment";
      note?: string;
      goalId?: string;
      /** Idempotency key for this submit (see lib/api/client-request-id.ts). */
      clientRequestId?: string;
    }
  ) => Promise<void>;
  /** When provided, pool deposits can be funded from a personal cash account. */
  recordAccountTransaction?: (
    accountId: string,
    payload: {
      amount: number;
      occurredAt?: string;
      kind?: "deposit" | "withdrawal" | "adjustment";
      /** Idempotency key for this submit (see lib/api/client-request-id.ts). */
      clientRequestId?: string;
      note?: string;
    }
  ) => Promise<void>;
};

export function TabSavings({
  savings,
  configured,
  loading = false,
  personalAccounts,
  funds = [],
  savePools,
  saveGoals,
  recordPoolTransaction,
  recordAccountTransaction,
}: Props) {
  const [pools, setPools] = useState(savings.pools);
  const [goals, setGoals] = useState(savings.goals);
  const [editingPools, setEditingPools] = useState(false);
  const [editingPersonalGoals, setEditingPersonalGoals] = useState(false);
  const [editingSharedGoals, setEditingSharedGoals] = useState(false);
  const [savingPools, setSavingPools] = useState(false);
  const [savingGoals, setSavingGoals] = useState(false);
  const snackbar = useSnackbar();
  const [txRefresh, setTxRefresh] = useState(0);
  const [ledgerPoolId, setLedgerPoolId] = useState<string | null>(null);

  useEffect(() => {
    setPools(savings.pools);
    setGoals(savings.goals);
    console.info("[TabSavings] synced from server");
  }, [savings.pools, savings.goals, savings.totals.jointCash]);

  const allPersonalGoals = goals.filter((g) => g.scope === "individual");
  const allSharedGoals = goals.filter((g) => g.scope === "shared");
  const personalGoals = activeGoals(allPersonalGoals);
  const sharedGoals = activeGoals(allSharedGoals);
  const personalSummary = goalsSummary({
    goals: goalsFromSavingsGoals(personalGoals),
  } as DashboardState);
  const sharedSummary = goalsSummary({
    goals: goalsFromSavingsGoals(sharedGoals),
  } as DashboardState);

  const persistPools = async () => {
    setSavingPools(true);
    try {
      await savePools(pools);
      snackbar.show("Pools saved successfully");
      setEditingPools(false);
    } catch (e) {
      snackbar.show(e instanceof Error ? e.message : "Save failed", { error: true });
    } finally {
      setSavingPools(false);
    }
  };

  const persistGoals = async (which: "personal" | "shared") => {
    setSavingGoals(true);
    try {
      await saveGoals(goals);
      snackbar.show(
        which === "personal"
          ? "Your goals saved successfully"
          : "Shared goals saved successfully"
      );
      if (which === "personal") {
        setEditingPersonalGoals(false);
      } else {
        setEditingSharedGoals(false);
      }
    } catch (e) {
      snackbar.show(e instanceof Error ? e.message : "Save failed", { error: true });
    } finally {
      setSavingGoals(false);
    }
  };

  // Saving reloads the lists, which would drop unsaved changes in another open editor.
  const archiveDisabled =
    savingGoals || savingPools || editingPools || editingPersonalGoals || editingSharedGoals;

  const startPersonalGoalsEdit = () => {
    setGoals(savings.goals);
    setEditingPersonalGoals(true);
  };

  const startSharedGoalsEdit = () => {
    setGoals(savings.goals);
    setEditingSharedGoals(true);
  };

  /** Archive or restore one goal straight away (outside Edit). */
  const setGoalArchived = async (goal: SavingsGoal, archived: boolean) => {
    setSavingGoals(true);
    try {
      await saveGoals(
        savings.goals.map((g) =>
          g.id === goal.id ? { ...g, archivedOn: archived ? sgtTodayYmd() : null } : g
        )
      );
      snackbar.show(`${goal.name || "Goal"} ${archived ? "archived" : "restored"}`);
    } catch (e) {
      snackbar.show(e instanceof Error ? e.message : "Save failed", { error: true });
    } finally {
      setSavingGoals(false);
    }
  };

  if (loading && !configured) {
    return (
      <section className="panel on">
        <p className="loading">Loading your financial data…</p>
      </section>
    );
  }

  return (
    <section className="panel on">
      <Tip>
        <b>Personal cash</b> is on the Cash Accounts tab. Click a shared pool to record transactions.
        Goals below are progress stats — use Edit to change targets and timelines.
        Archive a goal once it&rsquo;s done: its history is kept.
      </Tip>
      {savings.paired ? (
        <>
          <div className="section-head">
            <h2>Shared pools</h2>
            {editingPools ? (
              <button
                type="button"
                className="btn sm"
                disabled={savingPools}
                onClick={() => void persistPools()}
              >
                {savingPools ? "Saving…" : "Save"}
              </button>
            ) : (
              <button
                type="button"
                className="btn ghost sm"
                onClick={() => {
                  setPools(savings.pools);
                  setEditingPools(true);
                }}
              >
                Edit
              </button>
            )}
          </div>
          <div className="card">
            {editingPools ? (
              <>
                {pools.map((p, i) => (
                  <div key={p.id} className="toolbar" style={{ marginBottom: 8 }}>
                    <input
                      type="text"
                      value={p.name}
                      onChange={(e) => {
                        const next = [...pools];
                        next[i] = { ...p, name: e.target.value };
                        setPools(next);
                      }}
                    />
                    <input
                      type="text"
                      value={p.notes}
                      placeholder="Notes"
                      onChange={(e) => {
                        const next = [...pools];
                        next[i] = { ...p, notes: e.target.value };
                        setPools(next);
                      }}
                    />
                    <label className="ctrl" style={{ fontSize: 13 }}>
                      <input
                        type="checkbox"
                        checked={p.includeInSavings}
                        onChange={(e) => {
                          const next = [...pools];
                          next[i] = { ...p, includeInSavings: e.target.checked };
                          setPools(next);
                        }}
                      />
                      Include in savings total
                    </label>
                    <button
                      type="button"
                      className="btn del sm"
                      onClick={() => setPools(pools.filter((_, j) => j !== i))}
                    >
                      del
                    </button>
                  </div>
                ))}
                <button
                  type="button"
                  className="btn ghost sm"
                  onClick={() =>
                    setPools([
                      ...pools,
                      {
                        id: `new-pool-${pools.length}`,
                        householdId: savings.householdId ?? "",
                        name: "Joint savings",
                        balance: 0,
                        notes: "",
                        sortOrder: pools.length,
                        includeInSavings: true,
                      },
                    ])
                  }
                >
                  + Shared pool
                </button>
              </>
            ) : pools.length === 0 ? (
              <p className="note">No shared pools yet. Click Edit to add one.</p>
            ) : (
              <>
                <div className="table-scroll">
                  <table className="ledger-table">
                    <thead>
                      <tr>
                        <th>Pool</th>
                        <th className="num">Balance</th>
                        <th>In savings?</th>
                        <th>Notes</th>
                      </tr>
                    </thead>
                    <tbody>
                      {savings.pools.map((p) => (
                        <tr
                          key={p.id}
                          className="ledger-row"
                          tabIndex={0}
                          role="button"
                          onClick={() => {
                            setLedgerPoolId(p.id);
                            console.info("[TabSavings] opened pool ledger", { id: p.id });
                          }}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              setLedgerPoolId(p.id);
                            }
                          }}
                        >
                          <td>
                            <strong>{p.name}</strong>
                          </td>
                          <td className="num">{fmt2(p.balance)}</td>
                          <td>{p.includeInSavings ? "Yes" : "No"}</td>
                          <td className="note" style={{ fontSize: 12 }}>
                            {p.notes || "—"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
            <p className="note" style={{ marginTop: 8 }}>
              Joint savings total: {fmt2(savings.totals.jointSavingsCash ?? savings.totals.jointCash)}
            </p>
          </div>
        </>
      ) : (
        <p className="note">Link a partner in ME → Settings to add shared savings pools.</p>
      )}

      <div className="section-head">
        <h2>Your goals</h2>
        {editingPersonalGoals ? (
          <button
            type="button"
            className="btn sm"
            disabled={savingGoals}
            onClick={() => void persistGoals("personal")}
          >
            {savingGoals ? "Saving…" : "Save"}
          </button>
        ) : (
          <button
            type="button"
            className="btn ghost sm"
            onClick={startPersonalGoalsEdit}
          >
            Edit
          </button>
        )}
      </div>
      <GoalsSection
        editing={editingPersonalGoals}
        onEdit={startPersonalGoalsEdit}
        goals={personalGoals}
        archivedGoals={allPersonalGoals.filter((g) => g.archivedOn)}
        archiveDisabled={archiveDisabled}
        onSetArchived={(g, archived) => void setGoalArchived(g, archived)}
        allGoals={goals}
        setGoals={setGoals}
        scope="individual"
        summary={personalSummary}
        personalAccounts={personalAccounts}
        funds={funds}
        pools={savings.pools}
        myUserId={savings.myUserId}
        members={savings.members}
      />

      {savings.paired ? (
        <>
          <div className="section-head">
            <h2>Shared goals</h2>
            {editingSharedGoals ? (
              <button
                type="button"
                className="btn sm"
                disabled={savingGoals}
                onClick={() => void persistGoals("shared")}
              >
                {savingGoals ? "Saving…" : "Save"}
              </button>
            ) : (
              <button
                type="button"
                className="btn ghost sm"
                onClick={startSharedGoalsEdit}
              >
                Edit
              </button>
            )}
          </div>
          <GoalsSection
            editing={editingSharedGoals}
            onEdit={startSharedGoalsEdit}
            goals={sharedGoals}
            archivedGoals={allSharedGoals.filter((g) => g.archivedOn)}
            archiveDisabled={archiveDisabled}
            onSetArchived={(g, archived) => void setGoalArchived(g, archived)}
            allGoals={goals}
            setGoals={setGoals}
            scope="shared"
            summary={sharedSummary}
            personalAccounts={personalAccounts}
            pools={savings.pools}
            myUserId={savings.myUserId}
            members={savings.members}
          />
          {!editingSharedGoals && allSharedGoals.length > 0 ? (
            <SharedContributionsLedger
              sharedGoals={allSharedGoals}
              myUserId={savings.myUserId}
            />
          ) : null}
        </>
      ) : null}

      {(() => {
        const pool =
          ledgerPoolId && !editingPools
            ? (savings.pools.find((p) => p.id === ledgerPoolId) ?? null)
            : null;
        if (!pool) return null;
        return (
          <SavingsLedgerModal
            target={{ variant: "pool", pool }}
            txRefresh={txRefresh}
            goalOptions={sharedGoals.map((g) => ({ id: g.id, name: g.name }))}
            fromAccountOptions={
              recordAccountTransaction
                ? personalAccounts.map((a) => ({ id: a.id, name: a.name }))
                : []
            }
            onClose={() => setLedgerPoolId(null)}
            onRecord={async (payload) => {
              // Pool variant never offers "payout" in its Type select.
              if (payload.kind === "payout") return;
              if (payload.fromAccountId && recordAccountTransaction) {
                // Same transfer pattern as fund deposits: debit the account as an
                // adjustment so it isn't counted as spending, then credit the pool.
                const fromName =
                  personalAccounts.find((a) => a.id === payload.fromAccountId)?.name ??
                  "Account";
                await recordAccountTransaction(payload.fromAccountId, {
                  amount: -payload.amount,
                  kind: "adjustment",
                  occurredAt: payload.occurredAt,
                  note: `Transfer to ${pool.name || "Shared pool"}`,
                  clientRequestId: deriveClientRequestId(payload.clientRequestId, "from"),
                });
                await recordPoolTransaction(pool.id, {
                  ...payload,
                  kind: payload.kind,
                  note: payload.note || `Transfer from ${fromName}`,
                });
              } else {
                await recordPoolTransaction(pool.id, { ...payload, kind: payload.kind });
              }
              setTxRefresh((k) => k + 1);
            }}
          />
        );
      })()}

      <Snackbar
        message={snackbar.message}
        variant={snackbar.variant}
        durationMs={snackbar.durationMs}
        onDismiss={snackbar.dismiss}
      />
    </section>
  );
}

function goalLinkedLabel(
  g: SavingsGoal,
  personalAccounts: UserSavingsAccount[],
  pools: SavingsPool[],
  funds: Fund[]
): string | null {
  if (g.linkedAccountId) {
    return personalAccounts.find((a) => a.id === g.linkedAccountId)?.name ?? null;
  }
  if (g.linkedPoolId) {
    return pools.find((p) => p.id === g.linkedPoolId)?.name ?? null;
  }
  if (g.linkedFundId) {
    return funds.find((f) => f.id === g.linkedFundId)?.name ?? null;
  }
  return null;
}

function GoalsSection({
  editing,
  goals,
  archivedGoals,
  archiveDisabled,
  onSetArchived,
  onEdit,
  allGoals,
  setGoals,
  scope,
  summary,
  personalAccounts,
  funds = [],
  pools,
  myUserId,
  members,
}: {
  editing: boolean;
  /** Active goals only. */
  goals: SavingsGoal[];
  archivedGoals: SavingsGoal[];
  archiveDisabled: boolean;
  /** Saves straight away; while editing, archiving is part of the draft instead. */
  onSetArchived: (goal: SavingsGoal, archived: boolean) => void;
  onEdit: () => void;
  allGoals: SavingsGoal[];
  setGoals: (g: SavingsGoal[]) => void;
  scope: "individual" | "shared";
  summary: ReturnType<typeof goalsSummary>;
  personalAccounts: UserSavingsAccount[];
  funds?: Fund[];
  pools: SavingsPool[];
  myUserId: string;
  members: { userId: string }[];
}) {
  const partnerUserId = members.find((m) => m.userId !== myUserId)?.userId ?? null;
  const { totT } = summary;
  const [showArchived, setShowArchived] = useState(false);

  const setDraftArchived = (goal: SavingsGoal, archived: boolean) =>
    setGoals(
      allGoals.map((g) =>
        g === goal ? { ...g, archivedOn: archived ? sgtTodayYmd() : null } : g
      )
    );

  const update = (i: number, patch: Partial<SavingsGoal>) => {
    const scoped = goals[i];
    const idx = allGoals.findIndex((g) => g === scoped);
    if (idx < 0) return;
    const next = [...allGoals];
    next[idx] = { ...next[idx], ...patch };
    setGoals(next);
  };

  const recalcPlan = (i: number, patch: Partial<SavingsGoal>) => {
    const scoped = goals[i];
    if (!scoped) return;
    const merged = { ...scoped, ...patch };
    const needed = monthlySavingNeeded({
      targetAmount: merged.targetAmount,
      savedAmount: merged.savedAmount,
      startDate: merged.startDate,
      targetDate: merged.targetDate,
    });
    const newMonthly = needed != null ? needed : 0;
    // Reset splits to 50/50 when plan changes (only for shared goals with a partner)
    const newSplits =
      scope === "shared" && myUserId && partnerUserId
        ? { [myUserId]: newMonthly / 2, [partnerUserId]: newMonthly / 2 }
        : merged.splits;
    update(i, { ...patch, monthlyContribution: newMonthly, splits: newSplits ?? null });
  };

  const updateSplit = (i: number, myAmount: number) => {
    const scoped = goals[i];
    if (!scoped || !myUserId) return;
    const partnerAmount = Math.max(0, scoped.monthlyContribution - myAmount);
    const newSplits: Record<string, number> = { [myUserId]: myAmount };
    if (partnerUserId) newSplits[partnerUserId] = partnerAmount;
    update(i, { splits: newSplits });
  };

  const add = () => {
    setGoals([
      ...allGoals,
      {
        id: `new-goal-${allGoals.length}`,
        scope,
        ownerUserId: scope === "individual" ? "self" : null,
        householdId: scope === "shared" ? "hh" : null,
        name: scope === "shared" ? "New shared goal" : "New goal",
        targetAmount: 5000,
        savedAmount: 0,
        startDate: null,
        targetDate: null,
        monthlyContribution: 0,
        splits: null,
        whereLabel: "",
        linkedAccountId: null,
        linkedPoolId: null,
        linkedFundId: null,
        sortOrder: allGoals.length,
        archivedOn: null,
      },
    ]);
  };

  const linkOptions =
    scope === "shared"
      ? pools.map((p) => ({ id: p.id, label: p.name, type: "pool" as const }))
      : [
          ...personalAccounts.map((a) => ({
            id: a.id,
            label: a.name,
            type: "account" as const,
          })),
          ...funds.map((f) => ({
            id: f.id,
            label: f.name,
            type: "fund" as const,
          })),
        ];

  return (
    <div className="card">
      {editing ? (
        <>
          <div className="table-scroll">
            <table className="goals-table">
              <thead>
                <tr>
                  <th>Goal</th>
                  <th className="num">Target</th>
                  <th>From</th>
                  <th>By</th>
                  <th className="num">Plan/mo</th>
                  {scope === "shared" ? (
                    <>
                      <th className="num">You</th>
                      <th className="num">Partner</th>
                    </>
                  ) : null}
                  <th>{scope === "shared" ? "Pool" : "Account"}</th>
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {goals.map((g, i) => (
                  <tr key={g.id}>
                    <td>
                      <input
                        type="text"
                        value={g.name}
                        onChange={(e) => update(i, { name: e.target.value })}
                        style={{ width: "100%", minWidth: 120 }}
                      />
                    </td>
                    <td className="num">
                      <DecimalInput
                        value={g.targetAmount}
                        onChange={(n) => update(i, { targetAmount: n })}
                      />
                    </td>
                    <td>
                      <input
                        type="month"
                        value={g.startDate?.slice(0, 7) ?? ""}
                        onChange={(e) =>
                          recalcPlan(i, {
                            startDate: e.target.value ? `${e.target.value}-01` : null,
                          })
                        }
                      />
                      {g.startDate ? (
                        <button
                          type="button"
                          className="btn ghost sm"
                          style={{ marginLeft: 4 }}
                          onClick={() => recalcPlan(i, { startDate: null })}
                        >
                          Clear
                        </button>
                      ) : null}
                    </td>
                    <td>
                      <input
                        type="month"
                        value={g.targetDate?.slice(0, 7) ?? ""}
                        onChange={(e) =>
                          recalcPlan(i, {
                            targetDate: e.target.value ? `${e.target.value}-01` : null,
                          })
                        }
                      />
                      {g.targetDate ? (
                        <button
                          type="button"
                          className="btn ghost sm"
                          style={{ marginLeft: 4 }}
                          onClick={() => recalcPlan(i, { targetDate: null })}
                        >
                          Clear
                        </button>
                      ) : null}
                    </td>
                    <td className="num">
                      <DecimalInput
                        value={g.monthlyContribution}
                        onChange={(n) => update(i, { monthlyContribution: n })}
                      />
                    </td>
                    {scope === "shared" ? (() => {
                      const myAmt = myUserId
                        ? (g.splits?.[myUserId] ?? g.monthlyContribution / 2)
                        : g.monthlyContribution / 2;
                      const partnerAmt = Math.max(0, g.monthlyContribution - myAmt);
                      return (
                        <>
                          <td className="num">
                            <DecimalInput
                              value={myAmt}
                              onChange={(n) => updateSplit(i, n)}
                            />
                          </td>
                          <td className="num" style={{ color: "var(--text-muted, #888)", paddingTop: 6 }}>
                            {fmt2(partnerAmt)}
                          </td>
                        </>
                      );
                    })() : null}
                    <td>
                      <select
                        value={
                          scope === "shared"
                            ? (g.linkedPoolId ?? "")
                            : (g.linkedAccountId ?? g.linkedFundId ?? "")
                        }
                        onChange={(e) => {
                          const v = e.target.value || null;
                          if (scope === "shared") {
                            update(i, { linkedPoolId: v, linkedAccountId: null });
                          } else {
                            const chosen = linkOptions.find((o) => o.id === v);
                            if (chosen?.type === "fund") {
                              update(i, { linkedFundId: v, linkedAccountId: null });
                            } else {
                              update(i, { linkedAccountId: v, linkedFundId: null });
                            }
                          }
                        }}
                        style={{ width: "100%", minWidth: 100 }}
                      >
                        <option value="">—</option>
                        {linkOptions.map((o) => (
                          <option key={o.id} value={o.id}>
                            {o.label}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td style={{ whiteSpace: "nowrap" }}>
                      {g.id.startsWith("new-") ? null : (
                        <button
                          type="button"
                          className="btn ghost sm"
                          style={{ marginRight: 4 }}
                          onClick={() => setDraftArchived(g, true)}
                        >
                          Archive
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn del sm"
                        onClick={() => setGoals(allGoals.filter((x) => x.id !== g.id))}
                      >
                        del
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <button
            type="button"
            className="btn ghost sm"
            style={{ marginTop: 8 }}
            onClick={add}
          >
            + Goal
          </button>
        </>
      ) : goals.length === 0 ? (
        <EmptyState
          emoji="🎯"
          title={archivedGoals.length > 0 ? "No active goals" : "No goals yet"}
          action={
            <button type="button" className="btn sm" onClick={onEdit}>
              Add a goal
            </button>
          }
        >
          Saving for a trip, a flat or a rainy day? Set a target and track how close you are.
        </EmptyState>
      ) : (
        <div className="table-scroll">
          <table className="goals-table">
            <thead>
              <tr>
                <th>Goal</th>
                <th className="num">Saved</th>
                <th className="num">Target</th>
                <th className="num">Plan/mo</th>
                {scope === "shared" ? (
                  <>
                    <th className="num">You</th>
                    <th className="num">Partner</th>
                  </>
                ) : null}
                <th>From</th>
                <th>By</th>
                <th>{scope === "shared" ? "Pool" : "Account"}</th>
              </tr>
            </thead>
            <tbody>
              {goals.map((g) => {
                const linked = goalLinkedLabel(g, personalAccounts, pools, funds);
                const jarHint =
                  scope === "shared" ? "Use pool above" : "Use ME account";
                const myAmt = scope === "shared" && myUserId
                  ? (g.splits?.[myUserId] ?? g.monthlyContribution / 2)
                  : null;
                const partnerAmt = myAmt != null
                  ? Math.max(0, g.monthlyContribution - myAmt)
                  : null;
                return (
                  <tr key={g.id}>
                    <td>
                      <strong>{g.name || "—"}</strong>
                      {goalReached(g) ? (
                        <>
                          {" "}
                          <span className="status-pill good">
                            <span aria-hidden="true">🎉</span> Reached
                          </span>{" "}
                          <button
                            type="button"
                            className="btn ghost sm"
                            disabled={archiveDisabled}
                            aria-label={`Archive ${g.name || "goal"}`}
                            onClick={() => onSetArchived(g, true)}
                          >
                            Archive
                          </button>
                        </>
                      ) : null}
                    </td>
                    <td className="num">{fmt2(g.savedAmount)}</td>
                    <td className="num">{fmt(g.targetAmount)}</td>
                    <td className="num">
                      {g.targetDate ? fmt(g.monthlyContribution) : "—"}
                    </td>
                    {scope === "shared" ? (
                      <>
                        <td className="num">{myAmt != null && g.targetDate ? fmt(myAmt) : "—"}</td>
                        <td className="num">{partnerAmt != null && g.targetDate ? fmt(partnerAmt) : "—"}</td>
                      </>
                    ) : null}
                    <td>{g.startDate ? g.startDate.slice(0, 7) : "—"}</td>
                    <td>{g.targetDate ? g.targetDate.slice(0, 7) : "—"}</td>
                    <td className="note" style={{ fontSize: 12 }}>
                      {linked ?? jarHint}
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr>
                <td>
                  <strong>Total</strong>
                </td>
                <td className="num">{fmt2(goals.reduce((s, g) => s + g.savedAmount, 0))}</td>
                <td className="num">{fmt(totT)}</td>
                <td className="num">{fmt(goals.reduce((s, g) => s + g.monthlyContribution, 0))}/mo</td>
                {scope === "shared" ? (
                  <>
                    <td className="num">
                      {fmt(goals.reduce((s, g) => {
                        const a = myUserId ? (g.splits?.[myUserId] ?? g.monthlyContribution / 2) : g.monthlyContribution / 2;
                        return s + (g.targetDate ? a : 0);
                      }, 0))}/mo
                    </td>
                    <td className="num">
                      {fmt(goals.reduce((s, g) => {
                        const a = myUserId ? (g.splits?.[myUserId] ?? g.monthlyContribution / 2) : g.monthlyContribution / 2;
                        return s + (g.targetDate ? Math.max(0, g.monthlyContribution - a) : 0);
                      }, 0))}/mo
                    </td>
                  </>
                ) : null}
                <td colSpan={scope === "shared" ? 3 : 3} />
              </tr>
            </tfoot>
          </table>
        </div>
      )}
      {!editing && goals.length > 0 ? <GoalsProgressBar goals={goals} /> : null}
      {archivedGoals.length > 0 ? (
        <div style={{ marginTop: 12 }}>
          <button
            type="button"
            className="disclosure-toggle"
            onClick={() => setShowArchived((v) => !v)}
            aria-expanded={showArchived}
          >
            <span className="caret">{showArchived ? "▾" : "▸"}</span>
            {showArchived ? "Hide" : "Show"} {archivedGoals.length} archived goal
            {archivedGoals.length === 1 ? "" : "s"}
          </button>
          {showArchived ? (
            <div className="table-scroll" style={{ marginTop: 8 }}>
              <table className="goals-table">
                <thead>
                  <tr>
                    <th>Goal</th>
                    <th className="num">Saved</th>
                    <th className="num">Target</th>
                    <th>Archived</th>
                    <th aria-label="Actions" />
                  </tr>
                </thead>
                <tbody>
                  {archivedGoals.map((g) => (
                    <tr key={g.id}>
                      <td>{g.name || "—"}</td>
                      <td className="num">{fmt2(g.savedAmount)}</td>
                      <td className="num">{fmt(g.targetAmount)}</td>
                      <td>{g.archivedOn}</td>
                      <td>
                        <button
                          type="button"
                          className="btn ghost sm"
                          disabled={!editing && archiveDisabled}
                          aria-label={`Restore ${g.name || "goal"}`}
                          onClick={() =>
                            editing ? setDraftArchived(g, false) : onSetArchived(g, false)
                          }
                        >
                          Restore
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
