import { apiError } from "@/lib/api/api-error";
import { NextRequest, NextResponse } from "next/server";
import { requireSessionUser } from "@/lib/auth/require-user";
import { deleteTaxAssessment, loadTaxAssessments } from "@/lib/tax/load";
import { createAuthedSupabaseClient } from "@/lib/supabase/authed";
import { isSupabaseAuthConfigured } from "@/lib/supabase/env";
import { withRequestId } from "@/lib/api/with-request-id";

type Params = { params: Promise<{ id: string }> };

/** Deletes a year of assessment and its plan. Payment expenses stay, unlinked. */
export const DELETE = withRequestId(async function DELETE(_req: NextRequest, { params }: Params) {
  if (!isSupabaseAuthConfigured()) {
    return NextResponse.json({ error: "Auth not configured" }, { status: 503 });
  }

  const auth = await requireSessionUser();
  if ("response" in auth) return auth.response;
  const { user } = auth;
  const { id } = await params;

  try {
    const supabase = await createAuthedSupabaseClient();
    await deleteTaxAssessment(supabase, user.id, id);
    const assessments = await loadTaxAssessments(supabase, user.id);
    return NextResponse.json({ assessments });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Failed to delete";
    console.error("[api/tax/[id]] DELETE failed", msg);
    return apiError("api/tax/[id]", msg, { fallback: "Failed to delete" });
  }
});
