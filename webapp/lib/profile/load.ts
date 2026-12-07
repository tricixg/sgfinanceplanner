import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  BtoPlannerPrefs,
  DashboardState,
  InsurancePolicy,
  IlpPolicy,
} from "@/lib/types";
import type { MilesPlannerPrefs } from "@/lib/miles/types";
import { DEFAULT_MILES_PREFS } from "@/lib/miles/award-chart";
import { isMilesProgram } from "@/lib/miles/programs";
import { createEmptyState } from "@/lib/finance/defaults";
import { normalizeBtoPlannerPrefs } from "@/lib/finance/bto";
import { sgtTodayYmd } from "@/lib/time/sgt";

export type FinanceProfile = Pick<
  DashboardState,
  | "monthlySal"
  | "salaryCreditDay"
  | "dateOfBirth"
  | "oa"
  | "sa"
  | "ma"
  | "moo"
  | "margin"
  | "cash"
  | "ccDebt"
  | "cashflowStartYm"
> & {
  btoPlanner?: BtoPlannerPrefs;
  milesPlanner?: MilesPlannerPrefs;
};

export async function loadFinanceProfile(
  supabase: SupabaseClient,
  userId: string
): Promise<FinanceProfile> {
  return profileFromRow(await loadFinanceProfileRow(supabase, userId));
}

type ProfileRow = Record<string, unknown>;

async function loadFinanceProfileRow(
  supabase: SupabaseClient,
  userId: string
): Promise<ProfileRow | null> {
  const { data, error } = await supabase
    .from("user_finance_profile")
    .select("*")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return (data as ProfileRow | null) ?? null;
}

function profileFromRow(data: ProfileRow | null): FinanceProfile {
  if (!data) return profileFromState(createEmptyState());
  return {
    monthlySal: Number(data.monthly_sal ?? 0),
    salaryCreditDay: Number(data.salary_credit_day ?? 25),
    dateOfBirth: data.date_of_birth ? String(data.date_of_birth).slice(0, 10) : "",
    oa: Number(data.oa ?? 0),
    sa: Number(data.sa ?? 0),
    ma: Number(data.ma ?? 0),
    moo: Number(data.moo ?? 0),
    margin: Number(data.margin ?? 0),
    cash: Number(data.cash ?? 0),
    ccDebt: Number(data.cc_debt ?? 0),
    cashflowStartYm: String(data.cashflow_start_ym ?? ""),
    btoPlanner: data.bto_planner
      ? normalizeBtoPlannerPrefs(data.bto_planner as Partial<BtoPlannerPrefs>, {
          monthlySal: Number(data.monthly_sal ?? 0),
          oa: Number(data.oa ?? 0),
        })
      : undefined,
    milesPlanner: normalizeMilesPlannerPrefs(data.miles_planner as Partial<MilesPlannerPrefs>),
  };
}

function normalizeMilesPlannerPrefs(
  raw: Partial<MilesPlannerPrefs> | null | undefined
): MilesPlannerPrefs | undefined {
  if (!raw || typeof raw !== "object" || Object.keys(raw).length === 0) return undefined;
  // Settings saved by the old single-balance tracker (goalMiles/displayProgram) fall back to defaults.
  const tier = Number(raw.targetTier);
  const earnPerMonth: MilesPlannerPrefs["earnPerMonth"] = {};
  for (const [k, v] of Object.entries(raw.earnPerMonth ?? {})) {
    const n = Number(v);
    if (isMilesProgram(k) && Number.isFinite(n) && n >= 0) earnPerMonth[k] = Math.round(n);
  }
  return {
    targetTier: Number.isInteger(tier) && tier >= 0 ? tier : DEFAULT_MILES_PREFS.targetTier,
    trip: raw.trip === "oneWay" ? "oneWay" : "return",
    earnOn: raw.earnOn === true,
    earnPerMonth,
  };
}

export function profileFromState(state: DashboardState): FinanceProfile {
  return {
    monthlySal: state.monthlySal,
    salaryCreditDay: state.salaryCreditDay,
    dateOfBirth: state.dateOfBirth ?? "",
    oa: state.oa,
    sa: state.sa,
    ma: state.ma,
    moo: state.moo,
    margin: state.margin,
    cash: state.cash,
    ccDebt: state.ccDebt,
    cashflowStartYm: state.cashflowStartYm,
    btoPlanner: state.btoPlanner,
    milesPlanner: state.milesPlanner,
  };
}

/** Merge a partial profile patch onto existing values (PATCH must not zero omitted fields). */
export function mergeFinanceProfile(
  current: FinanceProfile,
  patch: Partial<FinanceProfile>
): FinanceProfile {
  const monthlySal = patch.monthlySal ?? current.monthlySal;
  const oa = patch.oa ?? current.oa;
  return {
    ...current,
    ...patch,
    btoPlanner:
      patch.btoPlanner !== undefined
        ? normalizeBtoPlannerPrefs(patch.btoPlanner, { monthlySal, oa })
        : current.btoPlanner,
    milesPlanner: patch.milesPlanner !== undefined ? patch.milesPlanner : current.milesPlanner,
  };
}

/** A real calendar date in the past, giving an age between 0 and 120. */
export function isPlausibleDateOfBirth(value: string, today = sgtTodayYmd()): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
    return false;
  }
  return value <= today && y >= Number(today.slice(0, 4)) - 120;
}

/** Profile field → `user_finance_profile` column. */
const PROFILE_COLUMNS = {
  monthlySal: "monthly_sal",
  salaryCreditDay: "salary_credit_day",
  dateOfBirth: "date_of_birth",
  oa: "oa",
  sa: "sa",
  ma: "ma",
  moo: "moo",
  margin: "margin",
  cash: "cash",
  ccDebt: "cc_debt",
  cashflowStartYm: "cashflow_start_ym",
  btoPlanner: "bto_planner",
  milesPlanner: "miles_planner",
} as const satisfies Record<keyof FinanceProfile, string>;

function profileColumnValues(p: FinanceProfile): Record<keyof FinanceProfile, unknown> {
  const dob = p.dateOfBirth ?? "";
  return {
    monthlySal: p.monthlySal,
    salaryCreditDay: p.salaryCreditDay,
    dateOfBirth: dob === "" ? null : dob,
    oa: p.oa,
    sa: p.sa,
    ma: p.ma,
    moo: p.moo,
    margin: p.margin,
    cash: p.cash,
    ccDebt: p.ccDebt,
    cashflowStartYm: p.cashflowStartYm,
    btoPlanner: p.btoPlanner ?? {},
    milesPlanner: p.milesPlanner ?? {},
  };
}

/**
 * Writes only the columns named in `patch`. The BTO and Miles planner JSON is
 * normalised with defaults (e.g. BTO `applicationYm` = this month) when it is
 * loaded; writing that back on an unrelated save would freeze those defaults as
 * if the user had chosen them, so a column the patch leaves out is never written.
 */
export async function saveFinanceProfile(
  supabase: SupabaseClient,
  userId: string,
  patch: Partial<FinanceProfile>
): Promise<FinanceProfile> {
  const existing = await loadFinanceProfileRow(supabase, userId);
  const current = profileFromRow(existing);
  const merged = mergeFinanceProfile(current, patch);
  const dob = merged.dateOfBirth ?? "";
  if (dob !== "" && !isPlausibleDateOfBirth(dob)) {
    throw new Error("Invalid date of birth");
  }

  const values = profileColumnValues(merged);
  const patched = (Object.keys(PROFILE_COLUMNS) as (keyof FinanceProfile)[]).filter(
    (k) => patch[k] !== undefined
  );
  const updated_at = new Date().toISOString();

  if (existing) {
    const changes: Record<string, unknown> = { updated_at };
    for (const k of patched) changes[PROFILE_COLUMNS[k]] = values[k];
    const { error } = await supabase
      .from("user_finance_profile")
      .update(changes)
      .eq("user_id", userId);
    if (error) throw new Error(error.message);
  } else {
    // First save: every scalar column, but planner JSON only if the patch set it.
    const row: Record<string, unknown> = { user_id: userId, updated_at };
    for (const k of Object.keys(PROFILE_COLUMNS) as (keyof FinanceProfile)[]) {
      row[PROFILE_COLUMNS[k]] = values[k];
    }
    if (patch.btoPlanner === undefined) row.bto_planner = {};
    if (patch.milesPlanner === undefined) row.miles_planner = {};
    const { error } = await supabase
      .from("user_finance_profile")
      .upsert(row, { onConflict: "user_id" });
    if (error) throw new Error(error.message);
  }

  console.info("[profile] saved", {
    userId,
    keys: Object.keys(patch),
    monthlySal: merged.monthlySal,
  });
  return loadFinanceProfile(supabase, userId);
}

export async function loadInsurancePolicies(
  supabase: SupabaseClient,
  userId: string
): Promise<InsurancePolicy[]> {
  const { data, error } = await supabase
    .from("insurance_policies")
    .select("*")
    .eq("user_id", userId)
    .order("sort_order", { ascending: true });
  if (error) throw new Error(error.message);
  return (data ?? []).map((row) => ({
    id: String(row.id),
    name: String(row.name ?? ""),
    insurer: String(row.insurer ?? ""),
    monthlyPremium: Number(row.monthly_premium ?? 0),
    notes: String(row.notes ?? ""),
    deductionDay:
      typeof row.deduction_day === "number" && row.deduction_day >= 1
        ? row.deduction_day
        : undefined,
    defaultFinancialAccountId: row.default_financial_account_id
      ? String(row.default_financial_account_id)
      : undefined,
  }));
}

export async function saveInsurancePolicies(
  supabase: SupabaseClient,
  userId: string,
  incoming: InsurancePolicy[]
): Promise<InsurancePolicy[]> {
  const { data: existing } = await supabase
    .from("insurance_policies")
    .select("id")
    .eq("user_id", userId);
  const existingIds = new Set((existing ?? []).map((r) => String(r.id)));
  const incomingIds = new Set(incoming.filter((p) => p.id).map((p) => p.id!));

  const toDelete = [...existingIds].filter((id) => !incomingIds.has(id));
  if (toDelete.length) {
    await supabase.from("insurance_policies").delete().in("id", toDelete);
  }

  for (let i = 0; i < incoming.length; i++) {
    const p = incoming[i];
    const row = {
      user_id: userId,
      name: p.name ?? "",
      insurer: p.insurer ?? "",
      monthly_premium: p.monthlyPremium ?? 0,
      notes: p.notes ?? "",
      deduction_day: p.deductionDay ?? null,
      default_financial_account_id: p.defaultFinancialAccountId ?? null,
      sort_order: i,
    };
    if (p.id && existingIds.has(p.id)) {
      await supabase.from("insurance_policies").update(row).eq("id", p.id).eq("user_id", userId);
    } else {
      await supabase.from("insurance_policies").insert(row);
    }
  }
  return loadInsurancePolicies(supabase, userId);
}

export async function loadIlpPolicies(
  supabase: SupabaseClient,
  userId: string
): Promise<IlpPolicy[]> {
  const { data, error } = await supabase
    .from("ilp_policies")
    .select("*")
    .eq("user_id", userId)
    .order("sort_order", { ascending: true });
  if (error) throw new Error(error.message);
  return (data ?? []).map((row) => ({
    id: String(row.id),
    insurer: String(row.insurer ?? ""),
    planName: String(row.plan_name ?? ""),
    policyNo: String(row.policy_no ?? ""),
    premiumType: (row.premium_type === "single" ? "single" : "regular") as IlpPolicy["premiumType"],
    loadingType: (row.loading_type ?? "front-end") as IlpPolicy["loadingType"],
    monthlyPremium: Number(row.monthly_premium ?? 0),
    initialBonus: Number(row.initial_bonus ?? 0),
    accountValue: Number(row.account_value ?? 0),
    premiumAllocationPct: Number(row.premium_allocation_pct ?? 100),
    lockInEndYm: String(row.lock_in_end_ym ?? ""),
    policyStartYm: String(row.policy_start_ym ?? ""),
    surrenderChargeEndYm: String(row.surrender_charge_end_ym ?? ""),
    insuranceCover: Number(row.insurance_cover ?? 0),
    funds: String(row.funds ?? ""),
    freeFundSwitchesPerYear: Number(row.free_fund_switches_per_year ?? 0),
    notes: String(row.notes ?? ""),
    deductionDay:
      typeof row.deduction_day === "number" && row.deduction_day >= 1
        ? row.deduction_day
        : undefined,
    defaultFinancialAccountId: row.default_financial_account_id
      ? String(row.default_financial_account_id)
      : undefined,
  }));
}

export async function saveIlpPolicies(
  supabase: SupabaseClient,
  userId: string,
  incoming: IlpPolicy[]
): Promise<IlpPolicy[]> {
  const { data: existing } = await supabase
    .from("ilp_policies")
    .select("id")
    .eq("user_id", userId);
  const existingIds = new Set((existing ?? []).map((r) => String(r.id)));
  const incomingIds = new Set(incoming.filter((p) => p.id).map((p) => p.id!));

  const toDelete = [...existingIds].filter((id) => !incomingIds.has(id));
  if (toDelete.length) {
    await supabase.from("ilp_policies").delete().in("id", toDelete);
  }

  for (let i = 0; i < incoming.length; i++) {
    const p = incoming[i];
    const row = {
      user_id: userId,
      insurer: p.insurer ?? "",
      plan_name: p.planName ?? "",
      policy_no: p.policyNo ?? "",
      premium_type: p.premiumType ?? "regular",
      loading_type: p.loadingType ?? "front-end",
      monthly_premium: p.monthlyPremium ?? 0,
      initial_bonus: p.initialBonus ?? 0,
      account_value: p.accountValue ?? 0,
      premium_allocation_pct: p.premiumAllocationPct ?? 100,
      lock_in_end_ym: p.lockInEndYm ?? "",
      policy_start_ym: p.policyStartYm ?? "",
      surrender_charge_end_ym: p.surrenderChargeEndYm ?? "",
      insurance_cover: p.insuranceCover ?? 0,
      funds: p.funds ?? "",
      free_fund_switches_per_year: p.freeFundSwitchesPerYear ?? 0,
      notes: p.notes ?? "",
      deduction_day: p.deductionDay ?? null,
      default_financial_account_id: p.defaultFinancialAccountId ?? null,
      sort_order: i,
    };
    if (p.id && existingIds.has(p.id)) {
      await supabase.from("ilp_policies").update(row).eq("id", p.id).eq("user_id", userId);
    } else {
      await supabase.from("ilp_policies").insert(row);
    }
  }
  return loadIlpPolicies(supabase, userId);
}
