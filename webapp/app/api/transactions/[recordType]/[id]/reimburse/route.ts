import { apiError } from "@/lib/api/api-error";
import { NextRequest, NextResponse } from "next/server";
import { requireSessionUser } from "@/lib/auth/require-user";
import { createAuthedSupabaseClient } from "@/lib/supabase/authed";
import { isSupabaseAuthConfigured } from "@/lib/supabase/env";
import {
  normalizeRecordType,
  reimburseTransactionWithLedger,
} from "@/lib/transactions/actions";
import { withRequestId } from "@/lib/api/with-request-id";

type Params = { params: Promise<{ recordType: string; id: string }> };

export const POST = withRequestId(async function POST(req: NextRequest, { params }: Params) {
  if (!isSupabaseAuthConfigured()) {
    return NextResponse.json({ error: "Auth not configured" }, { status: 503 });
  }
  const auth = await requireSessionUser();
  if ("response" in auth) return auth.response;
  const { user } = auth;
  const { recordType: rawType, id } = await params;
  const recordType = normalizeRecordType(rawType);
  if (!recordType) {
    return NextResponse.json({ error: "Invalid record type" }, { status: 400 });
  }

  let body: {
    amount?: number;
    financialAccountId?: string;
    note?: string;
    incomeCategoryId?: string;
    benefitId?: string;
    benefitClaimDate?: string;
    statementId?: string;
    clientRequestId?: string;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const amount = Number(body.amount ?? 0);
  if (!(amount > 0)) {
    return NextResponse.json({ error: "Valid amount required" }, { status: 400 });
  }

  const supabase = await createAuthedSupabaseClient();
  try {
    const result = await reimburseTransactionWithLedger(supabase, user.id, {
      recordType,
      id,
      amount,
      financialAccountId: body.financialAccountId,
      note: body.note,
      incomeCategoryId: body.incomeCategoryId,
      benefitId: body.benefitId,
      benefitClaimDate: body.benefitClaimDate,
      statementId: body.statementId,
      clientRequestId:
        typeof body.clientRequestId === "string" && body.clientRequestId.length > 0 && body.clientRequestId.length <= 100
          ? body.clientRequestId
          : null,
    });
    return NextResponse.json(result);
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Reimburse failed";
    const status =
      msg === "Not found" || msg === "Statement not found" || msg === "Card not found"
        ? 404
        : msg === "Invalid income category" ||
            msg === "Invalid benefit" ||
            msg === "Reimbursement exceeds remaining amount" ||
            msg === "Cannot reimburse an income entry" ||
            msg.includes("exceeds statement outstanding") ||
            msg.includes("superseded by a newer statement") ||
            msg.includes("Payment exceeds outstanding")
          ? 400
          : 500;
    console.error("[transactions-action] reimburse failed", {
      recordType,
      id,
      msg,
    });
    return apiError("api/transactions/[recordType]/[id]/reimburse", msg, { status, fallback: "Reimburse failed" });
  }
});
