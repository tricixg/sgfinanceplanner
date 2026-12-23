import { apiError } from "@/lib/api/api-error";
import { NextResponse } from "next/server";
import { requireSessionUser } from "@/lib/auth/require-user";
import { loadContentBundle } from "@/lib/content/load";
import { createAuthedSupabaseClient } from "@/lib/supabase/authed";
import { isSupabaseAuthConfigured } from "@/lib/supabase/env";
import { withRequestId } from "@/lib/api/with-request-id";

export const GET = withRequestId(async function GET() {
  if (!isSupabaseAuthConfigured()) {
    return NextResponse.json({ configured: false });
  }

  const auth = await requireSessionUser();
  if ("response" in auth) return auth.response;
  const { user } = auth;

  try {
    const supabase = await createAuthedSupabaseClient();
    const bundle = await loadContentBundle(supabase, user.id);
    console.info("[api/content] GET", {
      userId: user.id,
      jobs: bundle.jobs.length,
      payouts: bundle.payouts.length,
    });
    return NextResponse.json({ configured: true, ...bundle });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Failed to load content tracker";
    console.error("[api/content] GET failed", msg);
    return apiError("api/content", msg, { fallback: "Failed to load content tracker" });
  }
});
