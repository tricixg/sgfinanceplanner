import { apiError } from "@/lib/api/api-error";
import { NextRequest, NextResponse } from "next/server";
import { requireSessionUser } from "@/lib/auth/require-user";
import { loadTaxAssessments, setTaxInstalmentMarkedPaid } from "@/lib/tax/load";
import { createAuthedSupabaseClient } from "@/lib/supabase/authed";
import { isSupabaseAuthConfigured } from "@/lib/supabase/env";
import { withRequestId } from "@/lib/api/with-request-id";

type Params = { params: Promise<{ id: string }> };

/** `{ markedPaidOn: "YYYY-MM-DD" | null }` — mark paid without a transaction, or clear it. */
export const PATCH = withRequestId(async function PATCH(req: NextRequest, { params }: Params) {
  if (!isSupabaseAuthConfigured()) {
    return NextResponse.json({ error: "Auth not configured" }, { status: 503 });
  }

  const auth = await requireSessionUser();
  if ("response" in auth) return auth.response;
  const { user } = auth;
  const { id } = await params;

  let body: { markedPaidOn?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const paidOn = typeof body.markedPaidOn === "string" ? body.markedPaidOn : null;

  try {
    const supabase = await createAuthedSupabaseClient();
    await setTaxInstalmentMarkedPaid(supabase, user.id, id, paidOn);
    const assessments = await loadTaxAssessments(supabase, user.id);
    return NextResponse.json({ assessments });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Failed to update";
    console.error("[api/tax/instalments/[id]] PATCH failed", msg);
    return apiError("api/tax/instalments/[id]", msg, {
      status: msg === "Tax instalment not found" ? 404 : 400,
      fallback: "Failed to update",
    });
  }
});
