"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import type { UnifiedTransaction } from "@/lib/transactions/types";
import { UNCATEGORIZED_CATEGORY_FILTER } from "@/lib/transactions/types";
import { fetchJson } from "@/lib/fetch-json";
import { fmtSigned2, fmt2 } from "@/lib/finance/helpers";
import { useFinancialAccounts } from "@/hooks/useFinancialAccounts";
import { useDomainEvent } from "@/hooks/useDomainEvent";
import { sgtTodayYmd, sgtYmdDaysAgo } from "@/lib/time/sgt";
import { Snackbar } from "@/components/Snackbar";
import { useSnackbar } from "@/hooks/useSnackbar";
import { TransactionActionModal } from "@/components/savings/TransactionActionModal";
import { reimbursementStatus } from "@/lib/transactions/reimburse-totals";
import { Icon } from "@/components/ui/Icon";
import { EmptyState, ErrorState, SkeletonLines } from "@/components/ui/States";
import { errorMessage } from "@/lib/ui/notify";

const PAGE_SIZE = 50;

function ReimbursedTag({ tx }: { tx: UnifiedTransaction }) {
  const full = reimbursementStatus(Math.abs(tx.amount), tx.reimbursedAmount) === "full";
  return (
    <span className={`tag ${full ? "t-ok" : "t-soon"}`}>
      {full
        ? "Reimbursed"
        : `Partial · ${fmt2(tx.reimbursedAmount)} of ${fmt2(Math.abs(tx.amount))}`}
    </span>
  );
}

type PeriodPreset = "" | "this_month" | "last_30" | "last_90" | "custom";

const SAVINGS_TYPES = ["deposit", "withdrawal", "adjustment"] as const;
const BUDGET_TYPES = ["expense", "subscription", "income"] as const;

function splitTypeFilter(type: string): { kind?: string; transactionType?: string } {
  if (!type) return {};
  if ((SAVINGS_TYPES as readonly string[]).includes(type)) return { kind: type };
  if ((BUDGET_TYPES as readonly string[]).includes(type)) return { transactionType: type };
  return {};
}

function readTypeFromSearchParams(searchParams: URLSearchParams): string {
  const type = searchParams.get("type")?.trim() ?? "";
  if (type) return type;
  const kind = searchParams.get("kind")?.trim() ?? "";
  if (kind) return kind;
  return searchParams.get("transactionType")?.trim() ?? "";
}

function isoTodaySgt(): string {
  return sgtTodayYmd();
}

function isoDaysAgoSgt(days: number): string {
  return sgtYmdDaysAgo(days);
}

function isoMonthStartSgt(): string {
  const today = sgtTodayYmd();
  return `${today.slice(0, 7)}-01`;
}

function periodToRange(period: Exclude<PeriodPreset, "" | "custom">): {
  dateFrom: string;
  dateTo: string;
} {
  const today = isoTodaySgt();
  if (period === "this_month") {
    return { dateFrom: isoMonthStartSgt(), dateTo: today };
  }
  if (period === "last_30") {
    return { dateFrom: isoDaysAgoSgt(29), dateTo: today };
  }
  return { dateFrom: isoDaysAgoSgt(89), dateTo: today };
}

function detectPeriod(dateFrom: string, dateTo: string): PeriodPreset {
  if (!dateFrom && !dateTo) return "";
  for (const preset of ["this_month", "last_30", "last_90"] as const) {
    const range = periodToRange(preset);
    if (range.dateFrom === dateFrom && range.dateTo === dateTo) return preset;
  }
  return "custom";
}

/** In-app return link (e.g. a dashboard drill-down); only the pages that link here are trusted. */
function readBackHref(searchParams: URLSearchParams): string {
  const back = searchParams.get("back")?.trim() ?? "";
  return /^\/(?:dashboard|past-cashflow)(?:[?#]|$)/.test(back) ? back : "";
}

function buildQuery(params: {
  accountId: string;
  financialAccountId: string;
  type: string;
  source: string;
  category: string;
  dateFrom: string;
  dateTo: string;
  offset: number;
}): string {
  const qs = new URLSearchParams({ limit: String(PAGE_SIZE), offset: String(params.offset) });
  if (params.accountId) qs.set("accountId", params.accountId);
  if (params.financialAccountId) qs.set("financialAccountId", params.financialAccountId);
  const { kind, transactionType } = splitTypeFilter(params.type);
  if (kind) qs.set("kind", kind);
  if (transactionType) qs.set("transactionType", transactionType);
  if (params.source && params.source !== "all") qs.set("source", params.source);
  if (params.category) qs.set("category", params.category);
  if (params.dateFrom) qs.set("dateFrom", params.dateFrom);
  if (params.dateTo) qs.set("dateTo", params.dateTo);
  return qs.toString();
}

export function TransactionsHistoryPage() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const accountId = searchParams.get("accountId") ?? "";
  const financialAccountId = searchParams.get("financialAccountId") ?? "";
  const type = readTypeFromSearchParams(searchParams);
  const source = searchParams.get("source") ?? "all";
  const category = searchParams.get("category") ?? "";
  const dateFrom = searchParams.get("dateFrom") ?? "";
  const dateTo = searchParams.get("dateTo") ?? "";
  const period = detectPeriod(dateFrom, dateTo);
  const backHref = readBackHref(searchParams);

  const [items, setItems] = useState<UnifiedTransaction[]>([]);
  const [total, setTotal] = useState(0);
  const [amountTotal, setAmountTotal] = useState<number | null>(null);
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [selectedTx, setSelectedTx] = useState<UnifiedTransaction | null>(null);
  const [categoryOptions, setCategoryOptions] = useState<string[]>([]);
  const snackbar = useSnackbar();

  const { accounts: financialAccounts } = useFinancialAccounts();

  const effectiveFinancialAccountId = useMemo(() => {
    if (financialAccountId) return financialAccountId;
    if (!accountId) return "";
    return financialAccounts.find((a) => a.savingsAccountId === accountId)?.id ?? "";
  }, [financialAccountId, accountId, financialAccounts]);

  const load = useCallback(
    async (append: boolean) => {
      const nextOffset = append ? offset : 0;
      if (append) setLoadingMore(true);
      else setLoading(true);
      setLoadError("");

      const qs = buildQuery({
        accountId,
        financialAccountId: effectiveFinancialAccountId,
        type,
        source,
        category,
        dateFrom,
        dateTo,
        offset: nextOffset,
      });

      try {
        const { res, data } = await fetchJson<{
          items?: UnifiedTransaction[];
          total?: number;
          nextOffset?: number | null;
          amountTotal?: number | null;
          error?: string;
        }>(`/api/transactions?${qs}`, { credentials: "include" });

        if (!res.ok) {
          throw new Error(data.error ?? "Failed to load transactions");
        }

        const nextItems = data.items ?? [];
        setItems((prev) => (append ? [...prev, ...nextItems] : nextItems));
        setTotal(data.total ?? 0);
        setAmountTotal(data.amountTotal ?? null);
        if (data.nextOffset != null) setOffset(data.nextOffset);
        else if (!append) setOffset(0);

        console.info("[TransactionsHistoryPage] loaded", {
          append,
          count: nextItems.length,
          total: data.total,
        });
      } catch (e) {
        console.error("[TransactionsHistoryPage] load failed", e);
        setLoadError(errorMessage(e, "Failed to load transactions"));
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [accountId, effectiveFinancialAccountId, type, source, category, dateFrom, dateTo, offset]
  );

  const loadCategoryOptions = useCallback(async () => {
    try {
      const { res, data } = await fetchJson<{ categories?: string[]; error?: string }>(
        "/api/transactions/categories",
        { credentials: "include" }
      );
      if (res.ok) setCategoryOptions(data.categories ?? []);
    } catch (e) {
      console.error("[TransactionsHistoryPage] category options load failed", e);
    }
  }, []);

  useEffect(() => {
    void loadCategoryOptions();
  }, [loadCategoryOptions]);

  useEffect(() => {
    setOffset(0);
    void load(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accountId, effectiveFinancialAccountId, type, source, category, dateFrom, dateTo]);

  useDomainEvent(
    ["expense:changed", "savings:changed", "accounts:changed"],
    () => {
      setOffset(0);
      void load(false);
      void loadCategoryOptions();
    }
  );

  const hasFilters = Boolean(
    accountId ||
      financialAccountId ||
      type ||
      source !== "all" ||
      category ||
      dateFrom ||
      dateTo
  );

  const selectedAccountValue = useMemo(() => {
    if (financialAccountId) return financialAccountId;
    if (accountId) {
      const fa = financialAccounts.find((a) => a.savingsAccountId === accountId);
      return fa?.id ?? "";
    }
    return "";
  }, [financialAccountId, accountId, financialAccounts]);

  const setFilters = (next: {
    accountId?: string;
    financialAccountId?: string;
    type?: string;
    source?: string;
    category?: string;
    dateFrom?: string;
    dateTo?: string;
  }) => {
    const params = new URLSearchParams();
    const a = next.accountId !== undefined ? next.accountId : accountId;
    const fa =
      next.financialAccountId !== undefined ? next.financialAccountId : financialAccountId;
    const t = next.type !== undefined ? next.type : type;
    const src = next.source !== undefined ? next.source : source;
    const cat = next.category !== undefined ? next.category : category;
    const from = next.dateFrom !== undefined ? next.dateFrom : dateFrom;
    const to = next.dateTo !== undefined ? next.dateTo : dateTo;
    if (a) params.set("accountId", a);
    if (fa) params.set("financialAccountId", fa);
    if (t) params.set("type", t);
    if (src && src !== "all") params.set("source", src);
    if (cat) params.set("category", cat);
    if (from) params.set("dateFrom", from);
    if (to) params.set("dateTo", to);
    if (backHref) params.set("back", backHref);
    const path = params.toString() ? `/transactions?${params}` : "/transactions";
    router.replace(path);
  };

  const setPeriod = (nextPeriod: PeriodPreset) => {
    if (!nextPeriod) {
      setFilters({ dateFrom: "", dateTo: "" });
      return;
    }
    if (nextPeriod === "custom") {
      console.info("[TransactionsHistoryPage] custom date range");
      if (!dateFrom && !dateTo) {
        const today = isoTodaySgt();
        setFilters({ dateFrom: today, dateTo: today });
      }
      return;
    }
    const range = periodToRange(nextPeriod);
    console.info("[TransactionsHistoryPage] period preset", { nextPeriod, ...range });
    setFilters({ dateFrom: range.dateFrom, dateTo: range.dateTo });
  };

  const clearFilters = () => {
    router.replace("/transactions");
  };

  // Keep a linked-in category selectable even before (or without) a matching option.
  const categorySelectOptions =
    category && category !== UNCATEGORIZED_CATEGORY_FILTER && !categoryOptions.includes(category)
      ? [category, ...categoryOptions]
      : categoryOptions;

  return (
    <>
      {backHref ? (
        <Link href={backHref} className="link-more tx-back">
          <Icon name="chevron-left" />
          {backHref.startsWith("/past-cashflow") ? "Past Cashflow" : "Dashboard"}
        </Link>
      ) : null}
      <div className="tx-filters">
        <label className="tx-filter">
          <span className="tx-filter-label">Account</span>
          <select
            value={selectedAccountValue}
            onChange={(e) => {
              const id = e.target.value;
              const fa = financialAccounts.find((a) => a.id === id);
              if (fa?.savingsAccountId) {
                setFilters({
                  financialAccountId: id,
                  accountId: fa.savingsAccountId,
                });
              } else if (fa) {
                setFilters({ financialAccountId: id, accountId: "" });
              } else {
                setFilters({ financialAccountId: "", accountId: "" });
              }
            }}
          >
            <option value="">All</option>
            {financialAccounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
                {a.accountType === "credit_card" ? " (card)" : ""}
              </option>
            ))}
          </select>
        </label>

        <label className="tx-filter">
          <span className="tx-filter-label">Transaction type</span>
          <select value={type} onChange={(e) => setFilters({ type: e.target.value })}>
            <option value="">Any</option>
            <option value="deposit">Deposit</option>
            <option value="withdrawal">Withdrawal</option>
            <option value="adjustment">Adjustment</option>
            <option value="expense">Expense</option>
            <option value="subscription">Subscription</option>
            <option value="income">Income</option>
          </select>
        </label>

        <label className="tx-filter">
          <span className="tx-filter-label">Source</span>
          <select value={source} onChange={(e) => setFilters({ source: e.target.value })}>
            <option value="all">All</option>
            <option value="savings">Ledger</option>
            <option value="budget">Budget</option>
            <option value="expense">Recorded</option>
          </select>
        </label>

        <label className="tx-filter">
          <span className="tx-filter-label">Category</span>
          <select value={category} onChange={(e) => setFilters({ category: e.target.value })}>
            <option value="">All</option>
            <option value={UNCATEGORIZED_CATEGORY_FILTER}>Uncategorized</option>
            {categorySelectOptions.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </label>

        <label className="tx-filter">
          <span className="tx-filter-label">Period</span>
          <select
            value={period}
            onChange={(e) => setPeriod(e.target.value as PeriodPreset)}
          >
            <option value="">Any</option>
            <option value="this_month">This month</option>
            <option value="last_30">Last 30 days</option>
            <option value="last_90">Last 90 days</option>
            <option value="custom">Custom range</option>
          </select>
        </label>

        <label className="tx-filter">
          <span className="tx-filter-label">From</span>
          <input
            type="date"
            value={dateFrom}
            max={dateTo || undefined}
            onChange={(e) =>
              setFilters({
                dateFrom: e.target.value,
                dateTo: dateTo && e.target.value > dateTo ? e.target.value : dateTo,
              })
            }
          />
        </label>
        <label className="tx-filter">
          <span className="tx-filter-label">To</span>
          <input
            type="date"
            value={dateTo}
            min={dateFrom || undefined}
            onChange={(e) => setFilters({ dateTo: e.target.value })}
          />
        </label>

        {hasFilters ? (
          <div className="tx-filters-actions">
            <button type="button" className="btn ghost sm" onClick={clearFilters}>
              Clear
            </button>
          </div>
        ) : null}
      </div>

      <section className="panel on">
        {loading ? (
          <div className="card">
            <SkeletonLines lines={8} label="Loading transactions" />
          </div>
        ) : loadError && items.length === 0 ? (
          <div className="card">
            <ErrorState message={loadError} onRetry={() => void load(false)} />
          </div>
        ) : items.length === 0 ? (
          <div className="card">
            <EmptyState
              icon="list"
              title={hasFilters ? "No matching transactions" : "No transactions yet"}
              action={
                hasFilters ? (
                  <button type="button" className="btn ghost sm" onClick={clearFilters}>
                    Clear filters
                  </button>
                ) : undefined
              }
            >
              {hasFilters
                ? "Try a wider period or fewer filters."
                : "Record savings on Cash Accounts, or log expenses and recurring payments."}
            </EmptyState>
          </div>
        ) : (
          <>
          {/* Small screens: a tappable list instead of an eight-column table. */}
          <div className="card tx-list" role="list">
            {items.map((tx) => {
              const incoming = tx.amount > 0;
              const title = tx.note?.trim() || tx.category || tx.typeLabel;
              const meta = [
                tx.category && tx.category !== title ? tx.category : null,
                tx.accountName,
              ]
                .filter(Boolean)
                .join(" · ");
              return (
                <button
                  type="button"
                  role="listitem"
                  className="list-row tx-list-row"
                  key={`m-${tx.recordType}-${tx.id}`}
                  onClick={() => setSelectedTx(tx)}
                >
                  <span className={`list-row-icon ${incoming ? "in" : ""}`}>
                    <Icon name={incoming ? "arrow-down-left" : "arrow-up-right"} />
                  </span>
                  <span className="list-row-main">
                    <span className="list-row-title">{title}</span>
                    <span className="list-row-sub">
                      {tx.date}
                      {tx.time ? ` ${tx.time}` : ""} ·{" "}
                      <span style={{ textTransform: "capitalize" }}>{tx.typeLabel}</span>
                    </span>
                    {meta ? <span className="list-row-sub">{meta}</span> : null}
                    {tx.reimbursedAmount > 0 ? (
                      <span className="list-row-sub">
                        <ReimbursedTag tx={tx} />
                      </span>
                    ) : null}
                  </span>
                  <span className="list-row-end">
                    <span className={`list-row-amount ${incoming ? "in" : ""}`}>
                      {fmtSigned2(tx.amount)}
                    </span>
                    {tx.balanceAfter != null ? (
                      <span className="list-row-sub">Bal {fmt2(tx.balanceAfter)}</span>
                    ) : null}
                  </span>
                </button>
              );
            })}
            {hasFilters && amountTotal != null ? (
              <div className="list-row tx-list-total">
                <span className="list-row-main">
                  <span className="list-row-title">Total ({total})</span>
                </span>
                <span className="list-row-end list-row-amount">{fmtSigned2(amountTotal)}</span>
              </div>
            ) : null}
          </div>

          <div className="card tx-table">
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Time</th>
                  <th>Category</th>
                  <th>Transaction</th>
                  <th className="num">Amount</th>
                  <th>Account</th>
                  <th>Note</th>
                  <th className="num">Balance</th>
                </tr>
              </thead>
              <tbody>
                {items.map((tx) => (
                  <tr
                    key={`${tx.recordType}-${tx.id}`}
                    style={{ cursor: "pointer" }}
                    onClick={() => setSelectedTx(tx)}
                  >
                    <td>{tx.date}</td>
                    <td>{tx.time || "—"}</td>
                    <td>{tx.category || "—"}</td>
                    <td style={{ textTransform: "capitalize" }}>{tx.typeLabel}</td>
                    <td className={`num ${tx.amount > 0 ? "pos" : ""}`}>
                      {fmtSigned2(tx.amount)}
                    </td>
                    <td>{tx.accountName ?? "—"}</td>
                    <td>
                      {tx.note || "—"}
                      {tx.reimbursedAmount > 0 ? (
                        <>
                          {" "}
                          <ReimbursedTag tx={tx} />
                        </>
                      ) : null}
                    </td>
                    <td className="num">
                      {tx.balanceAfter != null ? fmt2(tx.balanceAfter) : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
              {hasFilters && amountTotal != null ? (
                <tfoot>
                  <tr>
                    <th colSpan={4}>Total ({total})</th>
                    <th className="num">{fmtSigned2(amountTotal)}</th>
                    <th colSpan={3} />
                  </tr>
                </tfoot>
              ) : null}
            </table>
          </div>
          </div>
          </>
        )}

        {items.length < total ? (
          <button
            type="button"
            className="btn ghost sm"
            style={{ marginTop: 12 }}
            disabled={loadingMore}
            onClick={() => void load(true)}
          >
            {loadingMore ? "Loading…" : "Load more"}
          </button>
        ) : null}

        {!loading && items.length > 0 ? (
          <p className="note" style={{ marginTop: 10 }}>
            Showing {items.length} of {total}
          </p>
        ) : null}
      </section>
      {selectedTx ? (
        <TransactionActionModal
          tx={selectedTx}
          onClose={() => setSelectedTx(null)}
          onSaved={(m) => {
            snackbar.show(m);
            void load(false);
          }}
        />
      ) : null}
      <Snackbar
        message={snackbar.message}
        variant={snackbar.variant}
        durationMs={snackbar.durationMs}
        onDismiss={snackbar.dismiss}
      />
    </>
  );
}
