import { NextResponse } from "next/server";
import { apiError } from "@/lib/api/api-error";
import { withRequestId } from "@/lib/api/with-request-id";
import { requireSessionUser } from "@/lib/auth/require-user";
import { ilpAsPolicy, premiumsPaid, type PremiumsPaid, type RecordedPremium } from "@/lib/insurance/premiums-paid";
import { loadLoans } from "@/lib/loans/load";
import { loadIlpPolicies, loadInsurancePolicies } from "@/lib/profile/load";
import { createAuthedSupabaseClient } from "@/lib/supabase/authed";
import { isSupabaseAuthConfigured } from "@/lib/supabase/env";
import { sgtTodayYmd } from "@/lib/time/sgt";

/** Premiums paid so far per insurance and ILP policy id. */
export const GET = withRequestId(async function GET() {
  if (!isSupabaseAuthConfigured()) return NextResponse.json({ configured: false, paid: {} });
  const auth = await requireSessionUser();
  if ("response" in auth) return auth.response;
  const userId = auth.user.id;

  try {
    const supabase = await createAuthedSupabaseClient();
    const [insurance, ilp, loans, insuranceAdded, ilpAdded, expenses] = await Promise.all([
      loadInsurancePolicies(supabase, userId),
      loadIlpPolicies(supabase, userId),
      loadLoans(supabase, userId),
      supabase.from("insurance_policies").select("id, created_at").eq("user_id", userId),
      supabase.from("ilp_policies").select("id, created_at").eq("user_id", userId),
      supabase
        .from("expenses")
        .select("insurance_policy_id, ilp_policy_id, spent_at, amount")
        .eq("user_id", userId)
        .in("auto_category", ["insurance", "ilp"]),
    ]);
    const failed = insuranceAdded.error ?? ilpAdded.error ?? expenses.error;
    if (failed) throw new Error(failed.message);

    const addedOn = new Map<string, string>();
    for (const r of [...(insuranceAdded.data ?? []), ...(ilpAdded.data ?? [])]) {
      addedOn.set(String(r.id), sgtTodayYmd(new Date(String(r.created_at))));
    }
    const payments = new Map<string, RecordedPremium[]>();
    for (const e of expenses.data ?? []) {
      const id = e.insurance_policy_id ?? e.ilp_policy_id;
      if (!id) continue;
      const list = payments.get(String(id)) ?? [];
      list.push({ spentAt: String(e.spent_at).slice(0, 10), amount: Number(e.amount) });
      payments.set(String(id), list);
    }

    const today = sgtTodayYmd();
    const paid: Record<string, PremiumsPaid> = {};
    for (const p of insurance) {
      paid[p.id!] = premiumsPaid(p, {
        addedOn: addedOn.get(p.id!) ?? today,
        payments: payments.get(p.id!) ?? [],
        loan: loans.find((l) => l.id === p.instalmentLoanId),
        today,
      });
    }
    for (const p of ilp) {
      if (p.premiumType === "single") continue;
      paid[p.id!] = premiumsPaid(ilpAsPolicy(p), {
        addedOn: addedOn.get(p.id!) ?? today,
        payments: payments.get(p.id!) ?? [],
        today,
      });
    }
    return NextResponse.json({ configured: true, paid });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Failed to load premiums paid";
    console.error("[api/insurance/payments] GET failed", msg);
    return apiError("api/insurance/payments", msg, { fallback: "Failed to load premiums paid" });
  }
});
