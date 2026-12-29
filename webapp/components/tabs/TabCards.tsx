"use client";

import { Tip } from "@/components/ui/Tip";
import { useEffect, useMemo, useState } from "react";
import type { CreditCard, DashboardState } from "@/lib/types";
import type { OtherLoan } from "@/lib/other-loans/types";
import { aggregateOpenCycles } from "@/lib/cards/open-cycle-display";
import type { CardStatementComputed } from "@/lib/cards/types";
import { CATALOG_AS_OF } from "@/lib/cards/sg-card-catalog";
import type { SpendCategory } from "@/lib/cards/sg-card-catalog";
import {
  applyCatalogEntry,
  countCardsByRewardType,
  recommendCardForSpend,
  type CardRecommendation,
  type RewardPreference,
} from "@/lib/finance/card-rewards";
import { ensureCreditCardIds } from "@/lib/finance/card-linking";
import { getCatalogEntry } from "@/lib/cards/sg-card-catalog";
import { fmt2 } from "@/lib/finance/helpers";
import { fetchJson } from "@/lib/fetch-json";
import { useDomainLoadError } from "@/hooks/useDomainLoadError";
import { Snackbar } from "@/components/Snackbar";
import { useAccounts } from "@/hooks/useAccounts";
import { useCardStatements } from "@/hooks/useCardStatements";
import { useFinancialAccounts } from "@/hooks/useFinancialAccounts";
import { useSnackbar } from "@/hooks/useSnackbar";
import { dispatchDomainEvent } from "@/lib/events/domain-events";
import { CardPaymentModal } from "@/components/credit-cards/CardPaymentModal";
import { CardEditForm } from "@/components/credit-cards/CardEditForm";
import { CardListSection } from "@/components/credit-cards/CardListSection";
import { CardOpenCycleSection } from "@/components/credit-cards/CardOpenCycleSection";
import {
  CardStatementList,
  cashbackDraftChanged,
  cashbackDraftValue,
  keyedStatementAmount,
  statementIncludesPriorDraft,
} from "@/components/credit-cards/CardStatementList";
import { CardCashbackSummary } from "@/components/credit-cards/CardCashbackSummary";
import { CardRewardCaps } from "@/components/credit-cards/CardRewardCaps";
import { CardAnnualFees } from "@/components/credit-cards/CardAnnualFees";
import { CardRewardsAdvisor } from "@/components/credit-cards/CardRewardsAdvisor";
import { LoadErrorCallout } from "@/components/app/LoadErrorCallout";
type StatementPatchBody = {
  actualAmount?: number;
  minimumDue?: number | null;
  amountIncludesPriorBalance?: boolean;
  cashbackAmount?: number | null;
};

type CardsApi = {
  cards: CreditCard[];
  saveCards: (next: CreditCard[]) => Promise<void>;
  configured: boolean;
};

type Props = {
  state: DashboardState;
  setState: (s: DashboardState | ((p: DashboardState) => DashboardState)) => void;
  cardsApi?: CardsApi;
};

export function TabCards({ state: S, setState, cardsApi }: Props) {
  const creditCards = cardsApi?.configured ? cardsApi.cards : S.creditCards;
  const cardsLoadError = useDomainLoadError("cards").error;
  const statementsEnabled = Boolean(cardsApi?.configured);
  const [statementCycleOffset, setStatementCycleOffset] = useState(0);
  const {
    bundle,
    loading: statementsLoading,
    navigating: statementsNavigating,
    loadError: statementsError,
    reload: reloadStatements,
  } = useCardStatements(statementsEnabled, statementCycleOffset);
  const { reload: reloadFinancialAccounts } = useFinancialAccounts();
  const { configured: accountsConfigured, reload: reloadCashAccounts } = useAccounts();

  const snackbar = useSnackbar();
  const [initialLoadDone, setInitialLoadDone] = useState(!statementsEnabled);

  useEffect(() => {
    if (!statementsEnabled) {
      setInitialLoadDone(true);
      return;
    }
    if (!statementsLoading) {
      setInitialLoadDone(true);
    }
  }, [statementsEnabled, statementsLoading]);

  const [editing, setEditing] = useState(false);
  const [editDraft, setEditDraft] = useState<CreditCard[] | null>(null);
  const [savingConfig, setSavingConfig] = useState(false);
  const [spendAmount, setSpendAmount] = useState(500);
  const [spendCategory, setSpendCategory] = useState<SpendCategory>("dining");
  const [preference, setPreference] = useState<RewardPreference>("best");
  const [recommendation, setRecommendation] = useState<CardRecommendation | null>(null);
  const [payStatement, setPayStatement] = useState<CardStatementComputed | null>(null);
  const [draftActual, setDraftActual] = useState<Record<string, string>>({});
  const [draftMinDue, setDraftMinDue] = useState<Record<string, string>>({});
  const [draftIncludesPrior, setDraftIncludesPrior] = useState<Record<string, boolean>>({});
  const [draftCashback, setDraftCashback] = useState<Record<string, string>>({});
  const [savingRow, setSavingRow] = useState<string | null>(null);
  const [undoingRow, setUndoingRow] = useState<string | null>(null);
  const [confirmUndoStatementId, setConfirmUndoStatementId] = useState<string | null>(null);
  const [showOpenCycleDetail, setShowOpenCycleDetail] = useState(false);
  const [excludeCarriedFromOpenCycle, setExcludeCarriedFromOpenCycle] = useState(false);

  const openCycleAgg = useMemo(
    () => aggregateOpenCycles(bundle.openCycles, excludeCarriedFromOpenCycle),
    [bundle.openCycles, excludeCarriedFromOpenCycle]
  );

  const rewardCounts = useMemo(
    () => countCardsByRewardType(creditCards),
    [creditCards]
  );

  const statementByCardKey = useMemo(() => {
    const map = new Map<string, CardStatementComputed>();
    for (const s of bundle.statements) {
      map.set(s.creditCardKey, s);
    }
    return map;
  }, [bundle.statements]);

  const patchEditDraft = (updater: (prev: CreditCard[]) => CreditCard[]) => {
    setEditDraft((prev) => ensureCreditCardIds(updater(prev ?? creditCards)));
  };

  const updateCard = (i: number, patch: Partial<CreditCard>) => {
    patchEditDraft((prev) => prev.map((c, j) => (j === i ? { ...c, ...patch } : c)));
    console.info("[TabCards] updated card draft", { index: i, patch });
  };

  const applyCatalog = (i: number, catalogId: string) => {
    if (!catalogId) {
      updateCard(i, {
        catalogId: undefined,
        bank: undefined,
        rewardType: undefined,
        rewardHeadline: undefined,
        rewardRules: undefined,
      });
      return;
    }
    const entry = getCatalogEntry(catalogId);
    if (!entry) return;
    patchEditDraft((prev) =>
      prev.map((c, j) =>
        j === i
          ? {
              ...c,
              ...applyCatalogEntry(entry),
              statementDay: c.statementDay,
              paymentDueDay: c.paymentDueDay,
              interestRateApr: c.interestRateApr,
            }
          : c
      )
    );
    console.info("[TabCards] applied catalog", { catalogId });
  };

  const addCard = () => {
    patchEditDraft((prev) => [
      ...prev,
      {
        name: "New card",
        statementDay: 1,
        paymentDueDay: 21,
        statementAmount: 0,
        interestRateApr: 0,
      },
    ]);
    console.info("[TabCards] added card to draft");
  };

  const cardsInEdit = editDraft ?? creditCards;
  const visibleCreditCards = useMemo(
    () => creditCards.filter((c) => !c.hidden),
    [creditCards]
  );

  useEffect(() => {
    setDraftActual((prev) => {
      const next = { ...prev };
      let changed = false;
      for (const s of bundle.statements) {
        const keyed = keyedStatementAmount(s);
        if (next[s.id] === undefined && keyed != null) {
          next[s.id] = String(keyed);
          changed = true;
        }
      }
      return changed ? next : prev;
    });
    setDraftMinDue((prev) => {
      const next = { ...prev };
      let changed = false;
      for (const s of bundle.statements) {
        if (next[s.id] === undefined && s.minimumDue != null) {
          next[s.id] = String(s.minimumDue);
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [bundle.statements]);

  const saveStatementRow = async (stmt: CardStatementComputed) => {
    const cashbackRaw = cashbackDraftValue(stmt, draftCashback).trim();
    const cashbackChanged = cashbackDraftChanged(stmt, draftCashback);
    const cashbackAmount = cashbackRaw === "" ? null : parseFloat(cashbackRaw);
    if (cashbackAmount != null && (!Number.isFinite(cashbackAmount) || cashbackAmount < 0)) {
      snackbar.show("Enter cashback as an amount of 0 or more", { error: true });
      return;
    }

    // A paid statement's amounts are locked; only its cashback can still change.
    if (stmt.paidAt) {
      if (!cashbackChanged) return;
      await patchStatementRow(stmt, { cashbackAmount }, true);
      return;
    }

    const actualRaw = draftActual[stmt.id] ?? "";
    const minRaw = draftMinDue[stmt.id] ?? "";
    const actualAmount = actualRaw === "" ? undefined : parseFloat(actualRaw);
    const minimumDue = minRaw === "" ? null : parseFloat(minRaw);

    if (actualAmount !== undefined && (!Number.isFinite(actualAmount) || actualAmount < 0)) {
      return;
    }
    if (minimumDue != null && (!Number.isFinite(minimumDue) || minimumDue < 0)) {
      return;
    }
    const includesPrior = statementIncludesPriorDraft(stmt, draftIncludesPrior);
    const includesPriorChanged = includesPrior !== stmt.amountIncludesPriorBalance;
    if (actualAmount === undefined && minRaw === "" && !includesPriorChanged && !cashbackChanged) {
      return;
    }

    const body: StatementPatchBody = {};
    if (actualAmount !== undefined) body.actualAmount = actualAmount;
    if (minRaw !== "" || stmt.minimumDue != null) body.minimumDue = minimumDue;
    if (actualAmount !== undefined || includesPriorChanged) {
      body.amountIncludesPriorBalance = includesPrior;
    }
    if (cashbackChanged) body.cashbackAmount = cashbackAmount;
    await patchStatementRow(stmt, body, cashbackChanged);
  };

  const patchStatementRow = async (
    stmt: CardStatementComputed,
    body: StatementPatchBody,
    cashbackChanged: boolean
  ) => {
    setSavingRow(stmt.id);
    try {
      const { res, data } = await fetchJson<{ error?: string }>(
        `/api/credit-cards/statements/${stmt.id}`,
        {
          method: "PATCH",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }
      );
      if (!res.ok) throw new Error(data.error ?? "Failed to save");
      console.info("[TabCards] saved statement row", { id: stmt.id, body });
      if (cashbackChanged) {
        setDraftCashback((prev) => {
          const next = { ...prev };
          delete next[stmt.id];
          return next;
        });
        // Cashback counts as income, so cashflow and income views refresh too.
        dispatchDomainEvent(["cards:changed", "savings:changed"]);
      }
      await reloadStatements({ silent: true });
      snackbar.show(cashbackChanged && stmt.paidAt ? "Cashback saved" : "Statement saved");
    } catch (e) {
      console.error("[TabCards] save statement row failed", e);
      snackbar.show(
        e instanceof Error ? e.message : "Failed to save statement",
        { error: true }
      );
    } finally {
      setSavingRow(null);
    }
  };

  const runAdvisor = () => {
    const rec = recommendCardForSpend(creditCards, spendAmount, spendCategory, preference);
    setRecommendation(rec);
    console.info("[TabCards] recommend", { spendAmount, spendCategory, preference, rec });
  };

  const refreshBalancesAfterLedgerChange = async () => {
    if (!accountsConfigured) return;
    await reloadCashAccounts();
    await reloadFinancialAccounts();
    console.info("[TabCards] cash account balances refreshed");
  };

  const undoStatementPayment = async (stmt: CardStatementComputed) => {
    if (!stmt.paymentSavingsTransactionId) return;
    setConfirmUndoStatementId(null);
    setUndoingRow(stmt.id);
    try {
      const { res, data } = await fetchJson<{ error?: string }>(
        `/api/credit-cards/statements/${stmt.id}/pay?paymentTransactionId=${encodeURIComponent(stmt.paymentSavingsTransactionId)}`,
        { method: "DELETE", credentials: "include" }
      );
      if (!res.ok) throw new Error(data.error ?? "Failed to undo payment");
      console.info("[TabCards] undo payment ok", { statementId: stmt.id });
      dispatchDomainEvent([
        "expense:changed",
        "cards:changed",
        "accounts:changed",
        "savings:changed",
        "otherLoans:changed",
      ]);
      await reloadStatements({ silent: true });
      await refreshBalancesAfterLedgerChange();
      snackbar.show("Payment undone");
    } catch (e) {
      console.error("[TabCards] undo payment failed", e);
      snackbar.show(e instanceof Error ? e.message : "Failed to undo payment", {
        error: true,
      });
    } finally {
      setUndoingRow(null);
    }
  };

  const startEditing = () => {
    setEditDraft(ensureCreditCardIds([...creditCards]));
    setEditing(true);
    console.info("[TabCards] edit mode on");
  };

  const finishEditing = async () => {
    if (!editDraft) {
      setEditing(false);
      return;
    }
    setSavingConfig(true);
    try {
      const next = ensureCreditCardIds(editDraft);
      if (cardsApi?.configured) {
        await cardsApi.saveCards(next);
      } else {
        setState((prev) => ({ ...prev, creditCards: next }));
      }
      if (statementsEnabled) {
        await reloadStatements({ silent: true });
      }
      snackbar.show("Card configuration saved");
      setEditing(false);
      setEditDraft(null);
      console.info("[TabCards] edit mode off, saved");
    } catch (e) {
      console.error("[TabCards] save config failed", e);
      snackbar.show(e instanceof Error ? e.message : "Failed to save cards", {
        error: true,
      });
    } finally {
      setSavingConfig(false);
    }
  };

  if (statementsEnabled && !initialLoadDone) {
    return (
      <section className="panel on">
        <p className="loading">Loading credit cards and statements…</p>
      </section>
    );
  }

  return (
    <section className="panel on">
      {statementsError ? (
        <LoadErrorCallout
          title="Couldn’t load your card statements."
          onRetry={() => void reloadStatements()}
        >
          Statement balances below may be missing. Nothing has been changed.
        </LoadErrorCallout>
      ) : null}
      <Tip>
        Pick cards from the Singapore catalog (indicative as of {CATALOG_AS_OF}).
        Enter statement amount and minimum due for each card, then record payment from a
        cash account. Unpaid balances after the due date carry forward with daily interest.
      </Tip>

      <div className="grid g2" style={{ marginBottom: 16 }}>
        <div className="stat">
          <div className="lbl">Cards tracked</div>
          <div className="val">{creditCards.length}</div>
          <div className="note">
            {rewardCounts.miles} miles · {rewardCounts.cashback} cashback
            {rewardCounts.hybrid > 0 ? ` · ${rewardCounts.hybrid} hybrid` : ""}
          </div>
        </div>
        {statementsEnabled && bundle.openCycles.length > 0 && (
          <div className="stat accent">
            <div className="lbl">Est. next statements (all cards)</div>
            <div className="val">{fmt2(openCycleAgg.displayTotal)}</div>
            <div className="note">
              {excludeCarriedFromOpenCycle
                ? "New spend + interest only"
                : "Includes carried forward"}
              <br />
              <button
                type="button"
                className="btn ghost sm"
                style={{ marginTop: 4 }}
                onClick={() => setShowOpenCycleDetail((v) => !v)}
              >
                {showOpenCycleDetail ? "Hide" : "View"} open-cycle estimates
              </button>
            </div>
          </div>
        )}
      </div>

      {statementsEnabled && showOpenCycleDetail && (
        <CardOpenCycleSection
          openCycles={bundle.openCycles}
          openCycleAgg={openCycleAgg}
          excludeCarriedFromOpenCycle={excludeCarriedFromOpenCycle}
          onExcludeCarriedChange={setExcludeCarriedFromOpenCycle}
        />
      )}

      {statementsEnabled && <CardRewardCaps />}

      <div className="section-head">
        <h2>Card configuration</h2>
        {editing ? (
          <button
            type="button"
            className="btn sm"
            disabled={savingConfig}
            onClick={() => void finishEditing()}
          >
            {savingConfig ? "Saving…" : "Done"}
          </button>
        ) : (
          <button
            type="button"
            className="btn ghost sm"
            disabled={savingRow !== null || Boolean(cardsLoadError)}
            onClick={startEditing}
          >
            Edit
          </button>
        )}
      </div>

      {editing ? (
        <CardEditForm
          cards={cardsInEdit}
          saving={savingConfig}
          onUpdate={updateCard}
          onApplyCatalog={applyCatalog}
          onAdd={addCard}
        />
      ) : (
        <CardListSection
          cards={visibleCreditCards}
          onAdd={startEditing}
          addDisabled={savingRow !== null || Boolean(cardsLoadError)}
        />
      )}

      {statementsEnabled && (
        <>
          <div className="section-head" style={{ marginTop: 24 }}>
            <h2>Statements</h2>
            <div className="statement-cycle-nav">
              <button
                type="button"
                className="btn ghost sm"
                disabled={statementsNavigating || !bundle.navigation?.canGoOlder}
                onClick={() => {
                  setStatementCycleOffset((n) => n + 1);
                  console.info("[TabCards] statement cycle prev", {
                    nextOffset: statementCycleOffset + 1,
                  });
                }}
              >
                {statementsNavigating ? "…" : "Prev"}
              </button>
              <span className="statement-cycle-month">
                {bundle.navigation?.batchMonthLabel ?? "—"}
              </span>
              {statementCycleOffset > 0 ? (
                <button
                  type="button"
                  className="btn ghost sm"
                  disabled={statementsNavigating}
                  onClick={() => {
                    setStatementCycleOffset((n) => Math.max(0, n - 1));
                    console.info("[TabCards] statement cycle next", {
                      nextOffset: Math.max(0, statementCycleOffset - 1),
                    });
                  }}
                >
                  {statementsNavigating ? "…" : "Next"}
                </button>
              ) : null}
            </div>
          </div>
          <p className="note" style={{ marginBottom: 8 }}>
            {statementCycleOffset === 0
              ? "Current statement month for all cards — moves on for every card when the first card's statement for the month closes (e.g. a day-12 card closing moves a day-21 card to June too). Enter amounts from your bank statement, then save and record payment."
              : "Earlier statement month for all cards (Prev steps back one month together)."}
          </p>
          {statementsNavigating ? (
            <p className="note" style={{ marginBottom: 8 }}>
              Loading statements…
            </p>
          ) : null}
          <CardStatementList
            cards={creditCards}
            statementByCardKey={statementByCardKey}
            draftActual={draftActual}
            onDraftActualChange={setDraftActual}
            draftMinDue={draftMinDue}
            onDraftMinDueChange={setDraftMinDue}
            draftIncludesPrior={draftIncludesPrior}
            onDraftIncludesPriorChange={setDraftIncludesPrior}
            draftCashback={draftCashback}
            onDraftCashbackChange={setDraftCashback}
            savingRow={savingRow}
            undoingRow={undoingRow}
            savingConfig={savingConfig}
            onSaveRow={(stmt) => void saveStatementRow(stmt)}
            onUndoPayment={(stmt) => void undoStatementPayment(stmt)}
            onPay={setPayStatement}
            confirmUndoStatementId={confirmUndoStatementId}
            onRequestUndoPayment={(stmt) => setConfirmUndoStatementId(stmt.id)}
            onCancelUndoPayment={() => setConfirmUndoStatementId(null)}
          />

          <div className="section-head" style={{ marginTop: 24 }}>
            <h2>Cashback earned</h2>
          </div>
          <p className="note" style={{ marginBottom: 8 }}>
            From the cashback you enter on each statement. Your bank total already has it taken
            off, so it doesn&apos;t change what you owe; it counts as Cashback income in the
            month it was credited.
          </p>
          <CardCashbackSummary />
        </>
      )}

      {!statementsEnabled && (
        <p className="note" style={{ marginTop: 16 }}>
          Sign in with cloud sync to use statement cycles, tracked spend, and payments.
        </p>
      )}

      <CardRewardsAdvisor
        cards={creditCards}
        spendAmount={spendAmount}
        onSpendAmountChange={setSpendAmount}
        spendCategory={spendCategory}
        onSpendCategoryChange={setSpendCategory}
        preference={preference}
        onPreferenceChange={setPreference}
        recommendation={recommendation}
        onSuggest={runAdvisor}
      />

      {statementsEnabled && <CardAnnualFees />}

      {payStatement && (
        <CardPaymentModal
          statement={payStatement}
          onClose={() => setPayStatement(null)}
          onPaid={async () => {
            await reloadStatements({ silent: true });
            await refreshBalancesAfterLedgerChange();
            const { res, data } = await fetchJson<{ otherLoans?: OtherLoan[] }>(
              "/api/other-loans",
              { credentials: "include" }
            );
            if (res.ok) {
              setState((prev) => ({
                ...prev,
                otherLoans: data.otherLoans ?? prev.otherLoans,
              }));
            }
            snackbar.show("Payment recorded");
          }}
        />
      )}

      <Snackbar
        message={snackbar.message}
        variant={snackbar.variant}
        durationMs={snackbar.durationMs}
        onDismiss={snackbar.dismiss}
      />
    </section>
  );
}
