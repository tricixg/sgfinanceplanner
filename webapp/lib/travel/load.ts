import type { SupabaseClient } from "@supabase/supabase-js";
import { mapExpense } from "@/lib/savings/db-mappers";
import { fetchAllRows } from "@/lib/supabase/fetch-all";
import type { Expense } from "@/lib/savings/types";
import { loadReimbursementTotals } from "@/lib/transactions/reimburse-totals";
import { DEFAULT_TRAVEL_SUBCATEGORIES } from "@/lib/travel/defaults";
import { sanitizeFlights } from "@/lib/travel/itinerary";
import { parseTravelExpenseParts, TRAVEL_CATEGORY } from "@/lib/travel/notes";
import { mapSplitFromDb, myShareFromSplit } from "@/lib/travel/split";
import type {
  TravelCompanion,
  TravelExpenseRow,
  TravelSettlement,
  TravelSettlementDirection,
  TravelTrip,
  TravelFlight,
  TravelTripBudget,
  TravelTripStatus,
} from "@/lib/travel/types";

function mapTrip(row: Record<string, unknown>): TravelTrip {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    name: String(row.name ?? ""),
    country: String(row.country ?? ""),
    startDate: String(row.start_date).slice(0, 10),
    endDate: String(row.end_date).slice(0, 10),
    status: (row.status ?? "planned") as TravelTripStatus,
    sortOrder: Number(row.sort_order ?? 0),
    flights: sanitizeFlights(row.flights),
    accommodation: String(row.accommodation ?? ""),
  };
}

function mapCompanion(row: Record<string, unknown>): TravelCompanion {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    tripId: String(row.trip_id),
    name: String(row.name ?? ""),
    sortOrder: Number(row.sort_order ?? 0),
  };
}

function mapSettlement(row: Record<string, unknown>): TravelSettlement {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    tripId: String(row.trip_id),
    companionId: String(row.companion_id),
    direction: row.direction as TravelSettlementDirection,
    amount: Number(row.amount ?? 0),
    settledAt: String(row.settled_at).slice(0, 10),
    note: String(row.note ?? ""),
    financialAccountId: row.financial_account_id
      ? String(row.financial_account_id)
      : null,
    savingsTransactionId: row.savings_transaction_id
      ? String(row.savings_transaction_id)
      : null,
  };
}

function mapBudget(row: Record<string, unknown>): TravelTripBudget {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    tripId: String(row.trip_id),
    subCategory: String(row.sub_category ?? ""),
    budgetAmount: Number(row.budget_amount ?? 0),
    sortOrder: Number(row.sort_order ?? 0),
  };
}

export async function listTripsForYear(
  supabase: SupabaseClient,
  userId: string,
  year: number
): Promise<TravelTrip[]> {
  const from = `${year}-01-01`;
  const to = `${year}-12-31`;
  const { data, error } = await supabase
    .from("travel_trips")
    .select("*")
    .eq("user_id", userId)
    .lte("start_date", to)
    .gte("end_date", from)
    .order("start_date", { ascending: true })
    .order("sort_order", { ascending: true });
  if (error) throw new Error(error.message);
  return (data ?? []).map((r) => mapTrip(r));
}

/** Every calendar year touched by a trip, newest first. Matches what listTripsForYear returns. */
export async function listTripYears(supabase: SupabaseClient, userId: string): Promise<number[]> {
  const { data, error } = await supabase
    .from("travel_trips")
    .select("start_date, end_date")
    .eq("user_id", userId);
  if (error) throw new Error(error.message);
  const years = new Set<number>();
  for (const row of data ?? []) {
    const last = Number(String(row.end_date).slice(0, 4));
    for (let y = Number(String(row.start_date).slice(0, 4)); y <= last; y++) years.add(y);
  }
  return [...years].sort((a, b) => b - a);
}

/** The trip happening now or starting soonest on/after `today` (any year). */
export async function loadNextTrip(
  supabase: SupabaseClient,
  userId: string,
  today: string
): Promise<TravelTrip | null> {
  const { data, error } = await supabase
    .from("travel_trips")
    .select("*")
    .eq("user_id", userId)
    .gte("end_date", today)
    .order("start_date", { ascending: true })
    .order("sort_order", { ascending: true })
    .limit(1);
  if (error) throw new Error(error.message);
  const row = data?.[0];
  return row ? mapTrip(row) : null;
}

/**
 * Another trip of the user already called `name` (ignoring case), or null. Trip expenses are
 * matched by trip name, so creating or renaming a trip must not reuse one.
 */
export async function findTripNamed(
  supabase: SupabaseClient,
  userId: string,
  name: string,
  exceptTripId?: string
): Promise<TravelTrip | null> {
  const { data, error } = await supabase.from("travel_trips").select("*").eq("user_id", userId);
  if (error) throw new Error(error.message);
  const wanted = name.trim().toLowerCase();
  const row = (data ?? []).find(
    (r) => String(r.id) !== exceptTripId && String(r.name ?? "").trim().toLowerCase() === wanted
  );
  return row ? mapTrip(row) : null;
}

/** Shown to the user when a trip name is taken. */
export function tripNameTakenMessage(taken: TravelTrip): string {
  return `You already have a trip called "${taken.name}" (${taken.startDate} to ${taken.endDate}). Choose a different name, e.g. add the year.`;
}

export async function createTrip(
  supabase: SupabaseClient,
  userId: string,
  input: {
    name: string;
    country: string;
    startDate: string;
    endDate: string;
    status?: TravelTripStatus;
  }
): Promise<TravelTrip> {
  const { data, error } = await supabase
    .from("travel_trips")
    .insert({
      user_id: userId,
      name: input.name.trim(),
      country: input.country.trim(),
      start_date: input.startDate,
      end_date: input.endDate,
      status: input.status ?? "planned",
    })
    .select("*")
    .single();
  if (error) throw new Error(error.message);
  const trip = mapTrip(data);

  const { error: budgetErr } = await supabase.from("travel_trip_budgets").insert(
    DEFAULT_TRAVEL_SUBCATEGORIES.map((subCategory, i) => ({
      user_id: userId,
      trip_id: trip.id,
      sub_category: subCategory,
      budget_amount: 0,
      sort_order: i,
    }))
  );
  if (budgetErr) throw new Error(budgetErr.message);

  return trip;
}

export async function loadTrip(
  supabase: SupabaseClient,
  userId: string,
  tripId: string
): Promise<TravelTrip | null> {
  const { data, error } = await supabase
    .from("travel_trips")
    .select("*")
    .eq("id", tripId)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data ? mapTrip(data) : null;
}

export async function updateTrip(
  supabase: SupabaseClient,
  userId: string,
  tripId: string,
  patch: Partial<{
    name: string;
    country: string;
    startDate: string;
    endDate: string;
    status: TravelTripStatus;
    flights: TravelFlight[];
    accommodation: string;
  }>
): Promise<TravelTrip> {
  const dbPatch: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (patch.name != null) dbPatch.name = patch.name.trim();
  if (patch.country != null) dbPatch.country = patch.country.trim();
  if (patch.startDate != null) dbPatch.start_date = patch.startDate;
  if (patch.endDate != null) dbPatch.end_date = patch.endDate;
  if (patch.status != null) dbPatch.status = patch.status;
  if (patch.flights != null) dbPatch.flights = sanitizeFlights(patch.flights);
  if (patch.accommodation != null) dbPatch.accommodation = patch.accommodation.trim().slice(0, 300);

  const { data, error } = await supabase
    .from("travel_trips")
    .update(dbPatch)
    .eq("id", tripId)
    .eq("user_id", userId)
    .select("*")
    .single();
  if (error) throw new Error(error.message);
  return mapTrip(data);
}

export async function deleteTrip(
  supabase: SupabaseClient,
  userId: string,
  tripId: string
): Promise<void> {
  const { error } = await supabase
    .from("travel_trips")
    .delete()
    .eq("id", tripId)
    .eq("user_id", userId);
  if (error) throw new Error(error.message);
}

export async function listTripBudgets(
  supabase: SupabaseClient,
  userId: string,
  tripId: string
): Promise<TravelTripBudget[]> {
  const { data, error } = await supabase
    .from("travel_trip_budgets")
    .select("*")
    .eq("user_id", userId)
    .eq("trip_id", tripId)
    .order("sort_order", { ascending: true });
  if (error) throw new Error(error.message);
  return (data ?? []).map((r) => mapBudget(r));
}

export async function loadTripBudget(
  supabase: SupabaseClient,
  userId: string,
  budgetId: string
): Promise<TravelTripBudget | null> {
  const { data, error } = await supabase
    .from("travel_trip_budgets")
    .select("*")
    .eq("user_id", userId)
    .eq("id", budgetId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data ? mapBudget(data) : null;
}

export async function saveTripBudgets(
  supabase: SupabaseClient,
  userId: string,
  tripId: string,
  incoming: Array<{ id?: string; subCategory: string; budgetAmount: number }>
): Promise<TravelTripBudget[]> {
  const { data: existing, error: exErr } = await supabase
    .from("travel_trip_budgets")
    .select("id")
    .eq("user_id", userId)
    .eq("trip_id", tripId);
  if (exErr) throw new Error(exErr.message);

  const keep = new Set<string>();
  for (let i = 0; i < incoming.length; i++) {
    const row = incoming[i]!;
    const payload = {
      user_id: userId,
      trip_id: tripId,
      sub_category: row.subCategory.trim(),
      budget_amount: row.budgetAmount ?? 0,
      sort_order: i,
      updated_at: new Date().toISOString(),
    };
    const match =
      row.id && (existing ?? []).find((e) => String(e.id) === row.id) ? row.id : null;
    if (match) {
      keep.add(match);
      const { error } = await supabase
        .from("travel_trip_budgets")
        .update(payload)
        .eq("id", match)
        .eq("user_id", userId);
      if (error) throw new Error(error.message);
    } else {
      const { data, error } = await supabase
        .from("travel_trip_budgets")
        .insert(payload)
        .select("id")
        .single();
      if (error) throw new Error(error.message);
      if (data?.id) keep.add(String(data.id));
    }
  }

  for (const row of existing ?? []) {
    const id = String(row.id);
    if (keep.has(id)) continue;
    const { error } = await supabase
      .from("travel_trip_budgets")
      .delete()
      .eq("id", id)
      .eq("user_id", userId);
    if (error) throw new Error(error.message);
  }

  return listTripBudgets(supabase, userId, tripId);
}

export async function listTripCompanions(
  supabase: SupabaseClient,
  userId: string,
  tripId: string
): Promise<TravelCompanion[]> {
  const { data, error } = await supabase
    .from("travel_trip_companions")
    .select("*")
    .eq("user_id", userId)
    .eq("trip_id", tripId)
    .order("sort_order", { ascending: true });
  if (error) throw new Error(error.message);
  return (data ?? []).map((r) => mapCompanion(r));
}

export async function addTripCompanion(
  supabase: SupabaseClient,
  userId: string,
  tripId: string,
  name: string
): Promise<TravelCompanion> {
  const existing = await listTripCompanions(supabase, userId, tripId);
  const { data, error } = await supabase
    .from("travel_trip_companions")
    .insert({
      user_id: userId,
      trip_id: tripId,
      name: name.trim(),
      sort_order: existing.length,
    })
    .select("*")
    .single();
  if (error) throw new Error(error.message);
  console.info("[travel] companion added", { userId, tripId, name: name.trim() });
  return mapCompanion(data);
}

export async function updateTripCompanion(
  supabase: SupabaseClient,
  userId: string,
  tripId: string,
  companionId: string,
  name: string
): Promise<TravelCompanion> {
  const { data, error } = await supabase
    .from("travel_trip_companions")
    .update({ name: name.trim(), updated_at: new Date().toISOString() })
    .eq("id", companionId)
    .eq("user_id", userId)
    .eq("trip_id", tripId)
    .select("*")
    .single();
  if (error) throw new Error(error.message);
  return mapCompanion(data);
}

export async function deleteTripCompanion(
  supabase: SupabaseClient,
  userId: string,
  tripId: string,
  companionId: string
): Promise<void> {
  const { error } = await supabase
    .from("travel_trip_companions")
    .delete()
    .eq("id", companionId)
    .eq("user_id", userId)
    .eq("trip_id", tripId);
  if (error) throw new Error(error.message);
}

export async function listTripSettlements(
  supabase: SupabaseClient,
  userId: string,
  tripId: string
): Promise<TravelSettlement[]> {
  const { data, error } = await supabase
    .from("travel_companion_settlements")
    .select("*")
    .eq("user_id", userId)
    .eq("trip_id", tripId)
    .order("settled_at", { ascending: false })
    .order("id", { ascending: false });
  if (error) throw new Error(error.message);
  return (data ?? []).map((r) => mapSettlement(r));
}

export async function createTripSettlement(
  supabase: SupabaseClient,
  userId: string,
  tripId: string,
  input: {
    companionId: string;
    direction: TravelSettlementDirection;
    amount: number;
    settledAt: string;
    note?: string;
    financialAccountId?: string | null;
    savingsTransactionId?: string | null;
  }
): Promise<TravelSettlement> {
  const { data, error } = await supabase
    .from("travel_companion_settlements")
    .insert({
      user_id: userId,
      trip_id: tripId,
      companion_id: input.companionId,
      direction: input.direction,
      amount: input.amount,
      settled_at: input.settledAt,
      note: input.note?.trim() ?? "",
      financial_account_id: input.financialAccountId ?? null,
      savings_transaction_id: input.savingsTransactionId ?? null,
    })
    .select("*")
    .single();
  if (error) throw new Error(error.message);
  console.info("[travel] settlement recorded", {
    userId,
    tripId,
    companionId: input.companionId,
    direction: input.direction,
  });
  return mapSettlement(data);
}

type SplitMap = Map<string, ReturnType<typeof mapSplitFromDb>>;

function buildSplitMap(
  splits: Record<string, unknown>[],
  shares: Record<string, unknown>[],
  keep: (expenseId: string) => boolean = () => true
): SplitMap {
  const out: SplitMap = new Map();
  const sharesByExpense = new Map<string, Record<string, unknown>[]>();
  for (const row of shares) {
    const eid = String(row.expense_id);
    if (!keep(eid)) continue;
    const list = sharesByExpense.get(eid) ?? [];
    list.push(row);
    sharesByExpense.set(eid, list);
  }

  for (const row of splits) {
    const eid = String(row.expense_id);
    if (!keep(eid)) continue;
    out.set(eid, mapSplitFromDb(row, sharesByExpense.get(eid) ?? []));
  }
  return out;
}

export async function loadSplitsForExpenses(
  supabase: SupabaseClient,
  userId: string,
  expenseIds: string[]
): Promise<SplitMap> {
  if (expenseIds.length === 0) return new Map();

  const [{ data: splits, error: splitErr }, { data: shares, error: shareErr }] = await Promise.all([
    supabase
      .from("travel_expense_splits")
      .select("*")
      .eq("user_id", userId)
      .in("expense_id", expenseIds),
    supabase
      .from("travel_expense_split_shares")
      .select("*")
      .eq("user_id", userId)
      .in("expense_id", expenseIds),
  ]);
  if (splitErr) throw new Error(splitErr.message);
  if (shareErr) throw new Error(shareErr.message);
  return buildSplitMap(splits ?? [], shares ?? []);
}

/**
 * Every split of the user, with its shares, keyed by expense id. Loaded without waiting for
 * the expense list so it can run alongside it (PERF-06); pick the trip's expenses out of it
 * with `pickSplits`. Paged: shares can pass PostgREST's 1,000-row cap.
 */
export async function loadAllTravelSplits(
  supabase: SupabaseClient,
  userId: string
): Promise<{ splits: Record<string, unknown>[]; shares: Record<string, unknown>[] }> {
  const [splits, shares] = await Promise.all([
    fetchAllRows<Record<string, unknown>>((from, to) =>
      supabase
        .from("travel_expense_splits")
        .select("*")
        .eq("user_id", userId)
        .order("expense_id")
        .range(from, to)
    ),
    fetchAllRows<Record<string, unknown>>((from, to) =>
      supabase
        .from("travel_expense_split_shares")
        .select("*")
        .eq("user_id", userId)
        .order("expense_id")
        .order("id")
        .range(from, to)
    ),
  ]);
  return { splits, shares };
}

/** The same map `loadSplitsForExpenses(expenseIds)` returns, from `loadAllTravelSplits` rows. */
export function pickSplits(
  all: { splits: Record<string, unknown>[]; shares: Record<string, unknown>[] },
  expenseIds: string[]
): SplitMap {
  const wanted = new Set(expenseIds);
  return buildSplitMap(all.splits, all.shares, (eid) => wanted.has(eid));
}

/** Every budget row of the user's trips (paged), for picking out a set of trips in memory. */
export async function listAllTripBudgets(
  supabase: SupabaseClient,
  userId: string
): Promise<TravelTripBudget[]> {
  const rows = await fetchAllRows<Record<string, unknown>>((from, to) =>
    supabase
      .from("travel_trip_budgets")
      .select("*")
      .eq("user_id", userId)
      .order("trip_id")
      .order("id")
      .range(from, to)
  );
  return rows.map((r) => mapBudget(r));
}

export async function listTripExpenses(
  supabase: SupabaseClient,
  userId: string,
  trip: TravelTrip
): Promise<TravelExpenseRow[]> {
  const expenses = (await listAllTravelExpenses(supabase, userId)).reverse();

  const matched: { exp: ReturnType<typeof mapExpense>; parts: NonNullable<ReturnType<typeof parseTravelExpenseParts>> }[] = [];
  for (const exp of expenses) {
    const parts = parseTravelExpenseParts(trip.name, exp.note);
    if (!parts) continue;
    matched.push({ exp, parts });
  }

  const [splitMap, reimbursements] = await Promise.all([
    loadSplitsForExpenses(
      supabase,
      userId,
      matched.map((m) => m.exp.id)
    ),
    loadReimbursementTotals(supabase, userId),
  ]);

  return matched.map(({ exp, parts }) => {
    const split = splitMap.get(exp.id) ?? null;
    const budgetAmount = myShareFromSplit(split, exp.amount);
    return {
      id: exp.id,
      amount: exp.amount,
      budgetAmount,
      spentAt: exp.spentAt,
      spentTime: exp.spentTime ?? null,
      note: exp.note,
      extraNote: parts.extraNote,
      subCategory: parts.subCategory,
      financialAccountId: exp.financialAccountId,
      split,
      reimbursedAmount: reimbursements.expense.get(exp.id) ?? 0,
    };
  });
}

/**
 * All Travel-category expenses tagged (by note prefix) to any of `trips`,
 * regardless of the expense date. A trip's spend often lands outside the
 * trip's own year — e.g. flights for a 2027 trip booked in 2026 — so the
 * overview must not window expenses by the selected year.
 */
export async function listTravelExpensesForTrips(
  supabase: SupabaseClient,
  userId: string,
  trips: TravelTrip[]
): Promise<Expense[]> {
  if (trips.length === 0) return [];
  return filterExpensesTaggedToTrips(trips, await listAllTravelExpenses(supabase, userId));
}

/**
 * Every travel expense of the user, oldest first: those linked to the Travel budget line,
 * whatever it is called now, and unlinked ones filed under its original name. The query doesn't need the trips,
 * so callers can run it alongside the trip load and then `filterExpensesTaggedToTrips`.
 */
export async function listAllTravelExpenses(
  supabase: SupabaseClient,
  userId: string
): Promise<Expense[]> {
  const [linked, named] = await Promise.all([
    fetchAllRows<Record<string, unknown>>((from, to) =>
      supabase
        .from("expenses")
        .select("*, budget_lines!inner(system_key)")
        .eq("user_id", userId)
        .eq("budget_lines.system_key", "travel")
        .order("spent_at", { ascending: true })
        .order("id", { ascending: true })
        .range(from, to)
    ),
    fetchAllRows<Record<string, unknown>>((from, to) =>
      supabase
        .from("expenses")
        .select("*")
        .eq("user_id", userId)
        .eq("category", TRAVEL_CATEGORY)
        .order("spent_at", { ascending: true })
        .order("id", { ascending: true })
        .range(from, to)
    ),
  ]);
  const byId = new Map([...linked, ...named].map((r) => [String(r.id), mapExpense(r)]));
  return [...byId.values()].sort(
    (a, b) => a.spentAt.localeCompare(b.spentAt) || a.id.localeCompare(b.id)
  );
}

export function filterExpensesTaggedToTrips(trips: TravelTrip[], expenses: Expense[]): Expense[] {
  return expenses.filter((e) =>
    trips.some((t) => parseTravelExpenseParts(t.name, e.note) != null)
  );
}

/**
 * After a trip is renamed, move its expenses to the new name, whatever their date (flights are
 * often booked months before the trip). `prev` is the trip as it was before the rename.
 */
export async function renameTripExpenses(
  supabase: SupabaseClient,
  userId: string,
  prev: TravelTrip,
  newName: string
): Promise<void> {
  const [expenses, { data, error }] = await Promise.all([
    listAllTravelExpenses(supabase, userId),
    supabase.from("travel_trips").select("*").eq("user_id", userId).neq("id", prev.id),
  ]);
  if (error) throw new Error(error.message);
  const others = (data ?? []).map((r) => mapTrip(r));

  const prefixOld = `${prev.name.trim()} - `;
  const prefixNew = `${newName.trim()} - `;
  for (const expense of expenses) {
    const note = expense.note ?? "";
    if (!note.startsWith(prefixOld) || !belongsToTrip(prev, others, expense)) continue;
    const { error: renameErr } = await supabase
      .from("expenses")
      .update({
        note: `${prefixNew}${note.slice(prefixOld.length)}`,
        updated_at: new Date().toISOString(),
      })
      .eq("id", expense.id)
      .eq("user_id", userId);
    if (renameErr) throw new Error(renameErr.message);
  }
}

/**
 * Whether an expense tagged with `trip`'s name is really that trip's. New names must be unique,
 * but older trips may share one: among those, an expense goes to the first to end on or after its date (during the
 * trip, or booked ahead of it), else to the last to end. A longer name that also matches
 * ("Japan - Spring" vs "Japan") wins outright.
 */
function belongsToTrip(trip: TravelTrip, others: TravelTrip[], expense: Expense): boolean {
  const name = trip.name.trim();
  const tagged = others.filter((t) => parseTravelExpenseParts(t.name, expense.note) != null);
  if (tagged.some((t) => t.name.trim().length > name.length)) return false;

  const spent = expense.spentAt.slice(0, 10);
  const byEnd = [trip, ...tagged.filter((t) => t.name.trim() === name)].sort((a, b) =>
    a.endDate.localeCompare(b.endDate)
  );
  const owner = byEnd.find((t) => t.endDate >= spent) ?? byEnd[byEnd.length - 1];
  return owner.id === trip.id;
}
