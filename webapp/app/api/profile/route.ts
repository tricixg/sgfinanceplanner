import { apiError } from "@/lib/api/api-error";
import { NextRequest, NextResponse } from "next/server";
import { requireSessionUser } from "@/lib/auth/require-user";
import {
  loadFinanceProfile,
  loadIlpPolicies,
  loadInsurancePolicies,
  saveFinanceProfile,
  saveIlpPolicies,
  saveInsurancePolicies,
  profileFromState,
} from "@/lib/profile/load";
import { createAuthedSupabaseClient } from "@/lib/supabase/authed";
import { isSupabaseAuthConfigured } from "@/lib/supabase/env";
import type { DashboardState } from "@/lib/types";
import { saveErrorStatus } from "@/lib/sync/save-error";
import { withRequestId } from "@/lib/api/with-request-id";

export const GET = withRequestId(async function GET() {
  if (!isSupabaseAuthConfigured()) {
    return NextResponse.json({ configured: false });
  }
  const auth = await requireSessionUser();
  if ("response" in auth) return auth.response;

  try {
    const supabase = await createAuthedSupabaseClient();

    const [profile, insurancePolicies, ilpPolicies] = await Promise.all([
      loadFinanceProfile(supabase, auth.user.id),
      loadInsurancePolicies(supabase, auth.user.id),
      loadIlpPolicies(supabase, auth.user.id),
    ]);

    return NextResponse.json({
      configured: true,
      profile,
      insurancePolicies,
      ilpPolicies,
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Failed to load profile";
    console.error("[api/profile] GET failed", msg);
    return apiError("api/profile", msg, { fallback: "Failed to load profile" });
  }
});

export const PATCH = withRequestId(async function PATCH(req: NextRequest) {
  if (!isSupabaseAuthConfigured()) {
    return NextResponse.json({ error: "Auth not configured" }, { status: 503 });
  }
  const auth = await requireSessionUser();
  if ("response" in auth) return auth.response;

  let body: {
    profile?: Partial<ReturnType<typeof profileFromState>>;
    insurancePolicies?: DashboardState["insurancePolicies"];
    ilpPolicies?: DashboardState["ilpPolicies"];
    /** The only policies ever deleted; absence from the lists never deletes. */
    deletedInsuranceIds?: string[];
    deletedIlpIds?: string[];
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  try {
    const supabase = await createAuthedSupabaseClient();
    if (body.profile) {
      await saveFinanceProfile(supabase, auth.user.id, body.profile);
    }
    if (body.insurancePolicies) {
      await saveInsurancePolicies(
        supabase,
        auth.user.id,
        body.insurancePolicies,
        body.deletedInsuranceIds
      );
    }
    if (body.ilpPolicies) {
      await saveIlpPolicies(supabase, auth.user.id, body.ilpPolicies, body.deletedIlpIds);
    }

    const [profile, insurancePolicies, ilpPolicies] = await Promise.all([
      loadFinanceProfile(supabase, auth.user.id),
      loadInsurancePolicies(supabase, auth.user.id),
      loadIlpPolicies(supabase, auth.user.id),
    ]);

    return NextResponse.json({
      configured: true,
      profile,
      insurancePolicies,
      ilpPolicies,
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Failed to save profile";
    return apiError("api/profile", msg, { status: saveErrorStatus(e), fallback: "Failed to save profile" });
  }
});
