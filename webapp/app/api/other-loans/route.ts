import { apiError } from "@/lib/api/api-error";
import { NextRequest, NextResponse } from "next/server";
import { requireSessionUser } from "@/lib/auth/require-user";
import { loadOtherLoans, saveOtherLoans } from "@/lib/other-loans/load";
import type { OtherLoan } from "@/lib/other-loans/types";
import { createAuthedSupabaseClient } from "@/lib/supabase/authed";
import { isSupabaseAuthConfigured } from "@/lib/supabase/env";
import { saveErrorStatus } from "@/lib/sync/save-error";
import { withRequestId } from "@/lib/api/with-request-id";

export const GET = withRequestId(async function GET() {
  if (!isSupabaseAuthConfigured()) {
    return NextResponse.json({ configured: false, otherLoans: [] });
  }
  const auth = await requireSessionUser();
  if ("response" in auth) return auth.response;
  try {
    const supabase = await createAuthedSupabaseClient();
    const otherLoans = await loadOtherLoans(supabase, auth.user.id);
    return NextResponse.json({ configured: true, otherLoans });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Failed to load other loans";
    console.error("[api/other-loans] GET failed", msg);
    return apiError("api/other-loans", msg, { fallback: "Failed to load other loans" });
  }
});

export const PUT = withRequestId(async function PUT(req: NextRequest) {
  if (!isSupabaseAuthConfigured()) {
    return NextResponse.json({ error: "Auth not configured" }, { status: 503 });
  }
  const auth = await requireSessionUser();
  if ("response" in auth) return auth.response;
  let body: { otherLoans?: OtherLoan[]; deletedIds?: string[] };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  try {
    const supabase = await createAuthedSupabaseClient();
    const otherLoans = await saveOtherLoans(
      supabase,
      auth.user.id,
      body.otherLoans ?? [],
      body.deletedIds
    );
    return NextResponse.json({ configured: true, otherLoans });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Failed to save other loans";
    console.error("[api/other-loans] PUT failed", msg);
    return apiError("api/other-loans", msg, {
      status: saveErrorStatus(e),
      fallback: "Failed to save other loans",
    });
  }
});
