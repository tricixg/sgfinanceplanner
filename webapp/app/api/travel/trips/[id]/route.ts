import { apiError } from "@/lib/api/api-error";
import { NextRequest, NextResponse } from "next/server";
import { requireSessionUser } from "@/lib/auth/require-user";
import { sanitizeFlights } from "@/lib/travel/itinerary";
import { loadTrip, updateTrip, deleteTrip } from "@/lib/travel/load";
import { createAuthedSupabaseClient } from "@/lib/supabase/authed";
import { isSupabaseAuthConfigured } from "@/lib/supabase/env";
import { withRequestId } from "@/lib/api/with-request-id";

type Params = { params: Promise<{ id: string }> };

export const GET = withRequestId(async function GET(_req: NextRequest, { params }: Params) {
  if (!isSupabaseAuthConfigured()) {
    return NextResponse.json({ configured: false, item: null });
  }
  const auth = await requireSessionUser();
  if ("response" in auth) return auth.response;
  const { id } = await params;
  const supabase = await createAuthedSupabaseClient();
  const item = await loadTrip(supabase, auth.user.id, id);
  if (!item) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json({ item });
});

export const PUT = withRequestId(async function PUT(req: NextRequest, { params }: Params) {
  if (!isSupabaseAuthConfigured()) {
    return NextResponse.json({ error: "Auth not configured" }, { status: 503 });
  }
  const auth = await requireSessionUser();
  if ("response" in auth) return auth.response;
  const { id } = await params;
  let body: {
    name?: string;
    country?: string;
    startDate?: string;
    endDate?: string;
    status?: "planned" | "ongoing" | "completed";
    flights?: unknown;
    accommodation?: string;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const supabase = await createAuthedSupabaseClient();
  const prev = await loadTrip(supabase, auth.user.id, id);
  if (!prev) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const item = await updateTrip(supabase, auth.user.id, id, {
    name: body.name,
    country: body.country,
    startDate: body.startDate,
    endDate: body.endDate,
    status: body.status,
    flights: body.flights === undefined ? undefined : sanitizeFlights(body.flights),
    accommodation: typeof body.accommodation === "string" ? body.accommodation : undefined,
  });

  if (body.name && body.name.trim() && body.name.trim() !== prev.name) {
    const prefixOld = `${prev.name} - `;
    const prefixNew = `${item.name} - `;
    const { data: rows, error } = await supabase
      .from("expenses")
      .select("id, note")
      .eq("user_id", auth.user.id)
      .eq("category", "Travel")
      .gte("spent_at", prev.startDate)
      .lte("spent_at", prev.endDate);
    if (error) return apiError("api/travel/trips/[id]", error);
    for (const row of rows ?? []) {
      const note = String(row.note ?? "");
      if (!note.startsWith(prefixOld)) continue;
      const { error: renameErr } = await supabase
        .from("expenses")
        .update({ note: `${prefixNew}${note.slice(prefixOld.length)}`, updated_at: new Date().toISOString() })
        .eq("id", row.id)
        .eq("user_id", auth.user.id);
      if (renameErr) return apiError("api/travel/trips/[id]", renameErr);
    }
  }

  return NextResponse.json({ item });
});

export const DELETE = withRequestId(async function DELETE(_req: NextRequest, { params }: Params) {
  if (!isSupabaseAuthConfigured()) {
    return NextResponse.json({ error: "Auth not configured" }, { status: 503 });
  }
  const auth = await requireSessionUser();
  if ("response" in auth) return auth.response;
  const { id } = await params;
  const supabase = await createAuthedSupabaseClient();
  await deleteTrip(supabase, auth.user.id, id);
  return NextResponse.json({ ok: true });
});
