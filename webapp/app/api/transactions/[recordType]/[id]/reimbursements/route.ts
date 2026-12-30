import { NextRequest, NextResponse } from "next/server";
import { apiError } from "@/lib/api/api-error";
import { withRequestId } from "@/lib/api/with-request-id";
import { requireSessionUser } from "@/lib/auth/require-user";
import { createAuthedSupabaseClient } from "@/lib/supabase/authed";
import { isSupabaseAuthConfigured } from "@/lib/supabase/env";
import { normalizeRecordType } from "@/lib/transactions/actions";
import { loadReimbursementHistory } from "@/lib/transactions/reimbursement-history";

type Params = { params: Promise<{ recordType: string; id: string }> };

export const GET = withRequestId(async function GET(_req: NextRequest, { params }: Params) {
  if (!isSupabaseAuthConfigured()) {
    return NextResponse.json({ error: "Auth not configured" }, { status: 503 });
  }
  const auth = await requireSessionUser();
  if ("response" in auth) return auth.response;
  const { recordType: rawType, id } = await params;
  const recordType = normalizeRecordType(rawType);
  if (!recordType) {
    return NextResponse.json({ error: "Invalid record type" }, { status: 400 });
  }
  const supabase = await createAuthedSupabaseClient();
  try {
    const items = await loadReimbursementHistory(supabase, auth.user.id, recordType, id);
    return NextResponse.json({ items });
  } catch (e) {
    return apiError("api/transactions/[recordType]/[id]/reimbursements", e, {
      fallback: "Failed to load reimbursements",
    });
  }
});
