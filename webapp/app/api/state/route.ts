import { apiError } from "@/lib/api/api-error";
import { NextRequest, NextResponse } from "next/server";
import { requireSessionUser } from "@/lib/auth/require-user";
import { createAuthedSupabaseClient } from "@/lib/supabase/authed";
import { isSupabaseAuthConfigured } from "@/lib/supabase/env";
import type { DashboardState } from "@/lib/types";
import { withRequestId } from "@/lib/api/with-request-id";

type PrefsPayload = {
  prefs?: DashboardState["prefs"];
  _migrated_v2?: boolean;
};

function prefsOnlyFromRaw(raw: unknown): PrefsPayload {
  if (!raw || typeof raw !== "object") return { prefs: {} };
  const d = raw as Record<string, unknown>;
  return {
    prefs: (d.prefs as DashboardState["prefs"]) ?? {},
    _migrated_v2: Boolean(d._migrated_v2),
  };
}

export const GET = withRequestId(async function GET() {
  if (!isSupabaseAuthConfigured()) {
    console.info("[api/state] GET — Supabase not configured, returning prefs defaults");
    return NextResponse.json({
      data: { prefs: {} },
      updatedAt: null,
      source: "defaults",
    });
  }

  const auth = await requireSessionUser();
  if ("response" in auth) return auth.response;
  const { user } = auth;

  const supabase = await createAuthedSupabaseClient();
  const { data: row, error } = await supabase
    .from("dashboard_state")
    .select("data, updated_at")
    .eq("user_id", user.id)
    .maybeSingle();

  if (error) {
    console.error("[api/state] GET error", error.message);
    return apiError("api/state", error);
  }

  // Reading prefs never writes, and never creates a household: every endpoint that needs one
  // (savings, household, BTO, transactions, ...) calls ensureUserHousehold() itself.
  const slim = prefsOnlyFromRaw(row?.data);
  console.info("[api/state] GET ok (prefs only)", { userId: user.id });

  return NextResponse.json({
    data: slim,
    updatedAt: row?.updated_at ?? null,
    source: row ? "database" : "defaults",
  });
});

export const PUT = withRequestId(async function PUT(req: NextRequest) {
  if (!isSupabaseAuthConfigured()) {
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
    }
    const incoming =
      body && typeof body === "object" && "data" in (body as object)
        ? (body as { data: unknown }).data
        : body;
    const prefs =
      incoming && typeof incoming === "object" && "prefs" in (incoming as object)
        ? (incoming as PrefsPayload).prefs
        : {};
    console.info("[api/state] PUT — Supabase not configured, prefs only");
    return NextResponse.json({
      data: { prefs: prefs ?? {} },
      updatedAt: new Date().toISOString(),
      source: "memory",
      warning: "Supabase not configured — data not persisted",
    });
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

  const incoming =
    body && typeof body === "object" && "data" in (body as object)
      ? (body as { data: unknown }).data
      : body;

  const prefs =
    incoming && typeof incoming === "object" && "prefs" in (incoming as object)
      ? (incoming as PrefsPayload).prefs ?? {}
      : {};

  const slim: PrefsPayload = { prefs, _migrated_v2: true };

  const supabase = await createAuthedSupabaseClient();
  const { data: row, error } = await supabase
    .from("dashboard_state")
    .upsert({
      user_id: user.id,
      data: slim,
      updated_at: new Date().toISOString(),
    })
    .select("updated_at")
    .single();

  if (error) {
    console.error("[api/state] PUT error", error.message);
    return apiError("api/state", error);
  }

  console.info("[api/state] PUT ok (prefs only)", { userId: user.id });

  return NextResponse.json({
    data: slim,
    updatedAt: row.updated_at,
    source: "database",
  });
});

/**
 * Save some prefs keys, keeping the rest as stored. Each feature saves only its own key, so a
 * tab or device holding older prefs cannot overwrite another feature's data.
 */
export const PATCH = withRequestId(async function PATCH(req: NextRequest) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const patch = (body as { prefs?: unknown } | null)?.prefs;
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) {
    return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  }

  if (!isSupabaseAuthConfigured()) {
    return NextResponse.json({
      data: { prefs: patch },
      warning: "Supabase not configured — data not persisted",
    });
  }

  const auth = await requireSessionUser();
  if ("response" in auth) return auth.response;
  const { user } = auth;

  const supabase = await createAuthedSupabaseClient();
  const { data: row, error: readError } = await supabase
    .from("dashboard_state")
    .select("data")
    .eq("user_id", user.id)
    .maybeSingle();
  if (readError) {
    console.error("[api/state] PATCH read error", readError.message);
    return apiError("api/state", readError);
  }

  const slim: PrefsPayload = {
    prefs: { ...prefsOnlyFromRaw(row?.data).prefs, ...patch },
    _migrated_v2: true,
  };
  const { error } = await supabase
    .from("dashboard_state")
    .upsert({ user_id: user.id, data: slim, updated_at: new Date().toISOString() });
  if (error) {
    console.error("[api/state] PATCH error", error.message);
    return apiError("api/state", error);
  }

  console.info("[api/state] PATCH ok", { userId: user.id, keys: Object.keys(patch) });
  return NextResponse.json({ data: slim });
});
