import { apiError } from "@/lib/api/api-error";
import { NextRequest, NextResponse } from "next/server";
import { requireSessionUser } from "@/lib/auth/require-user";
import { deleteContentJob, loadContentBundle, updateContentJob } from "@/lib/content/load";
import type { ContentJobInput } from "@/lib/content/types";
import { createAuthedSupabaseClient } from "@/lib/supabase/authed";
import { isSupabaseAuthConfigured } from "@/lib/supabase/env";
import { withRequestId } from "@/lib/api/with-request-id";

type Params = { params: Promise<{ id: string }> };

export const PATCH = withRequestId(async function PATCH(req: NextRequest, { params }: Params) {
  if (!isSupabaseAuthConfigured()) {
    return NextResponse.json({ error: "Auth not configured" }, { status: 503 });
  }

  const auth = await requireSessionUser();
  if ("response" in auth) return auth.response;
  const { user } = auth;
  const { id } = await params;

  let body: ContentJobInput;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  }

  try {
    const supabase = await createAuthedSupabaseClient();
    await updateContentJob(supabase, user.id, id, body);
    return NextResponse.json(await loadContentBundle(supabase, user.id));
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Failed to save the job";
    console.error("[api/content/jobs/[id]] PATCH failed", msg);
    return apiError("api/content/jobs/[id]", msg, { status: msg === "Not found" ? 404 : 400, fallback: "Failed to save the job" });
  }
});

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
    await deleteContentJob(supabase, user.id, id);
    return NextResponse.json(await loadContentBundle(supabase, user.id));
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Failed to delete the job";
    console.error("[api/content/jobs/[id]] DELETE failed", msg);
    return apiError("api/content/jobs/[id]", msg, { status: msg === "Not found" ? 404 : 400, fallback: "Failed to delete the job" });
  }
});
