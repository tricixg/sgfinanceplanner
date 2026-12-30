import type { SupabaseClient } from "@supabase/supabase-js";
import { mapExpense } from "@/lib/savings/db-mappers";
import { fetchAllRows } from "@/lib/supabase/fetch-all";
import type { Expense } from "@/lib/savings/types";
import { loadReimbursementTotals } from "@/lib/transactions/reimburse-totals";
import { DEFAULT_TRAVEL_SUBCATEGORIES } from "@/lib/travel/defaults";
import { sanitizeFlights } from "@/lib/travel/itinerary";
import { parseTravelExpenseParts, TRAVEL_CATEGORY } from "@/lib/travel/notes";
import { assignExpensesToTrips } from "@/lib/travel/trip-link";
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

async function listAllTrips(supabase: SupabaseClient, userId: string): Promise<TravelTrip[]> {
  const rows = await fetchAllRows<Record<string, unknown>>((from, to) =>
    supabase.from("travel_trips").select("*").eq("user_id", userId).order("id").range(from, to)
  );
  return rows.map((r) => mapTrip(r));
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
 * Another trip of the user already called `name` (ignoring case), or null. Notes name
 * the trip, and unlinked expenses are found by it, so a trip must not reuse one.
 */
export async function findTripNamed(
  supabase: SupabaseClient,
  userId: string,
  name: string,
  exceptTripId?: string
): Promise<TravelTrip | null> {
  const wanted = name.trim().toLowerCase();
  const trips = await listAllTrips(supabase, userId);
  return trips.find((t) => t.id !== exceptTripId && t.name.trim().toLowerCase() === wanted) ?? null;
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
  const matched = filterExpensesOfTrips([trip], await listAllTravelExpenses(supabase, userId))
    .reverse()
    .map((exp) => ({
      exp,
      // A linked expense stays in the trip even if its note can't be read.
      parts: parseTravelExpenseParts(trip.name, exp.note) ?? {
        subCategory: "Misc",
        extraNote: exp.note,
      },
    }));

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
 * All travel expenses belonging to any of `trips`,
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
  return filterExpensesOfTrips(trips, await listAllTravelExpenses(supabase, userId));
}

/**
 * Every travel expense of the user, oldest first: those linked to the Travel budget line,
 * whatever it is called now, and unlinked ones filed under its original name. Each has the
 * trip it belongs to in `travelTripId`; pick out a set of trips with `filterExpensesOfTrips`.
 */
export async function listAllTravelExpenses(
  supabase: SupabaseClient,
  userId: string
): Promise<Expense[]> {
  const [trips, linked, named] = await Promise.all([
    listAllTrips(supabase, userId),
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
  return assignExpensesToTrips(trips, [...byId.values()]).sort(
    (a, b) => a.spentAt.localeCompare(b.spentAt) || a.id.localeCompare(b.id)
  );
}

export function filterExpensesOfTrips(trips: TravelTrip[], expenses: Expense[]): Expense[] {
  const ids = new Set(trips.map((t) => t.id));
  return expenses.filter((e) => e.travelTripId != null && ids.has(e.travelTripId));
}

/**
 * Before a trip is renamed, put the new name in its expenses' notes and link any found only by
 * the old name. `trip` still has the old name: if this fails part-way, renaming again picks up
 * where it stopped, and the expenses stay in the trip either way.
 */
export async function renameTripExpenses(
  supabase: SupabaseClient,
  userId: string,
  trip: TravelTrip,
  newName: string
): Promise<void> {
  const prefixOld = `${trip.name.trim()} - `;
  const prefixNew = `${newName.trim()} - `;
  const expenses = filterExpensesOfTrips([trip], await listAllTravelExpenses(supabase, userId));
  for (const { id, note } of expenses) {
    if (!note.startsWith(prefixOld)) continue;
    // "Japan" to "Japan - Spring": done already by an earlier attempt.
    if (prefixNew.startsWith(prefixOld) && note.startsWith(prefixNew)) continue;
    const { error } = await supabase
      .from("expenses")
      .update({
        note: `${prefixNew}${note.slice(prefixOld.length)}`,
        travel_trip_id: trip.id,
        updated_at: new Date().toISOString(),
      })
      .eq("id", id)
      .eq("user_id", userId);
    if (error) throw new Error(error.message);
  }
}

/**
 * Before a note edited in Transactions is saved: drop the expense's trip link if the new note
 * no longer names that trip, so it leaves the trip or moves to the one it names now.
 */
export async function unlinkTripIfNoteLeavesIt(
  supabase: SupabaseClient,
  userId: string,
  expenseId: string,
  newNote: string
): Promise<void> {
  const { data, error } = await supabase
    .from("expenses")
    .select("*")
    .eq("id", expenseId)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data?.travel_trip_id || String(data.note ?? "") === newNote) return;
  const trip = await loadTrip(supabase, userId, String(data.travel_trip_id));
  if (trip && parseTravelExpenseParts(trip.name, newNote)) return;
  const { error: unlinkErr } = await supabase
    .from("expenses")
    .update({ travel_trip_id: null })
    .eq("id", expenseId)
    .eq("user_id", userId);
  if (unlinkErr) throw new Error(unlinkErr.message);
}
