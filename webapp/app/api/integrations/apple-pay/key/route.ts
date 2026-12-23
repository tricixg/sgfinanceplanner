import { NextResponse } from "next/server";
import { apiError } from "@/lib/api/api-error";
import { withRequestId } from "@/lib/api/with-request-id";
import { createApplePayKey, deleteApplePayKey, getApplePayKeyStatus } from "@/lib/apple-pay/keys";
import { requireSessionUser } from "@/lib/auth/require-user";
import { createAuthedSupabaseClient } from "@/lib/supabase/authed";
import { isSupabaseAuthConfigured } from "@/lib/supabase/env";

const SCOPE = "api/integrations/apple-pay/key";

const notConfigured = () =>
  NextResponse.json({ error: "Auth not configured" }, { status: 503 });

const message = (e: unknown) => (e instanceof Error ? e.message : "Unknown error");

export const GET = withRequestId(async function GET() {
  if (!isSupabaseAuthConfigured()) return notConfigured();
  const auth = await requireSessionUser();
  if ("response" in auth) return auth.response;
  try {
    const status = await getApplePayKeyStatus(await createAuthedSupabaseClient(), auth.user.id);
    return NextResponse.json({
      connected: status !== null,
      createdAt: status?.createdAt ?? null,
      lastUsedAt: status?.lastUsedAt ?? null,
      url: `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/log-expense`,
      shortcutUrl: process.env.APPLE_PAY_SHORTCUT_URL || null,
    });
  } catch (e) {
    return apiError(SCOPE, message(e), { fallback: "Couldn't load Apple Pay status" });
  }
});

export const POST = withRequestId(async function POST() {
  if (!isSupabaseAuthConfigured()) return notConfigured();
  const auth = await requireSessionUser();
  if ("response" in auth) return auth.response;
  try {
    const key = await createApplePayKey(await createAuthedSupabaseClient(), auth.user.id);
    return NextResponse.json({ key }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return apiError(SCOPE, message(e), { fallback: "Couldn't create a key" });
  }
});

export const DELETE = withRequestId(async function DELETE() {
  if (!isSupabaseAuthConfigured()) return notConfigured();
  const auth = await requireSessionUser();
  if ("response" in auth) return auth.response;
  try {
    await deleteApplePayKey(await createAuthedSupabaseClient(), auth.user.id);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return apiError(SCOPE, message(e), { fallback: "Couldn't disconnect Apple Pay" });
  }
});
