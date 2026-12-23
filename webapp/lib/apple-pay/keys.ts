import { createHash, randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";

export type ApplePayKeyStatus = { createdAt: string; lastUsedAt: string | null };

/** Must match hashIngestKey in supabase/functions/log-expense/tap.ts. */
export function hashApplePayKey(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}

export async function getApplePayKeyStatus(
  supabase: SupabaseClient,
  userId: string
): Promise<ApplePayKeyStatus | null> {
  const { data, error } = await supabase
    .from("apple_pay_keys")
    .select("created_at, last_used_at")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data ? { createdAt: data.created_at, lastUsedAt: data.last_used_at } : null;
}

/** Creates the user's key, replacing any earlier one. The plain key is only ever returned here. */
export async function createApplePayKey(supabase: SupabaseClient, userId: string): Promise<string> {
  const key = randomBytes(32).toString("hex");
  const { error } = await supabase.from("apple_pay_keys").upsert({
    user_id: userId,
    key_hash: hashApplePayKey(key),
    created_at: new Date().toISOString(),
    last_used_at: null,
  });
  if (error) throw new Error(error.message);
  return key;
}

export async function deleteApplePayKey(supabase: SupabaseClient, userId: string): Promise<void> {
  const { error } = await supabase.from("apple_pay_keys").delete().eq("user_id", userId);
  if (error) throw new Error(error.message);
}
