import { apiError } from "@/lib/api/api-error";
import { NextRequest, NextResponse } from "next/server";
import { requireSessionUser } from "@/lib/auth/require-user";
import {
  loadTaxAssessments,
  parseTaxAssessmentInput,
  saveTaxAssessment,
} from "@/lib/tax/load";
import { createAuthedSupabaseClient } from "@/lib/supabase/authed";
import { isSupabaseAuthConfigured } from "@/lib/supabase/env";
import { withRequestId } from "@/lib/api/with-request-id";

/** Every year of assessment with its payment plan and payments. */
export const GET = withRequestId(async function GET() {
  if (!isSupabaseAuthConfigured()) {
    return NextResponse.json({ configured: false, assessments: [] });
  }

  const auth = await requireSessionUser();
  if ("response" in auth) return auth.response;
  const { user } = auth;

  try {
    const supabase = await createAuthedSupabaseClient();
    const assessments = await loadTaxAssessments(supabase, user.id);
    console.info("[api/tax] GET", { userId: user.id, assessments: assessments.length });
    return NextResponse.json({ configured: true, assessments });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Failed to load tax";
    console.error("[api/tax] GET failed", msg);
    return apiError("api/tax", msg, { fallback: "Failed to load tax" });
  }
});

/** Create or update one year of assessment (with `id` = update) and its payment plan. */
export const POST = withRequestId(async function POST(req: NextRequest) {
  if (!isSupabaseAuthConfigured()) {
    return NextResponse.json({ error: "Auth not configured" }, { status: 503 });
  }

  const auth = await requireSessionUser();
  if ("response" in auth) return auth.response;
  const { user } = auth;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const parsed = parseTaxAssessmentInput(body);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });

  try {
    const supabase = await createAuthedSupabaseClient();
    const id = await saveTaxAssessment(supabase, user.id, parsed.value);
    const assessments = await loadTaxAssessments(supabase, user.id);
    return NextResponse.json({ id, assessments });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Failed to save";
    console.error("[api/tax] POST failed", msg);
    return apiError("api/tax", msg, { status: 400, fallback: "Failed to save" });
  }
});
