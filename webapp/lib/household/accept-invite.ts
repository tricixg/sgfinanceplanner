import type { SupabaseClient } from "@supabase/supabase-js";
import { SaveError } from "@/lib/sync/save-error";

function inviteError(message: string | undefined, fallback: string): SaveError {
  const msg = message ?? "";
  if (msg.includes("household_full")) {
    return new SaveError("That household already has two members.", 409);
  }
  if (msg.includes("invite_not_found")) {
    return new SaveError("Invite not found or no longer pending.", 409);
  }
  if (msg.includes("not_authenticated")) {
    return new SaveError("Sign in required.", 401);
  }
  return new SaveError(msg || fallback, 500);
}

/**
 * Accept a pending partner invite via the accept_partner_invite() SQL function
 * (migration 066). It validates the invite for the caller's email, moves the
 * membership, enforces the 2-member cap and marks the invite accepted in one
 * transaction. Returns the joined household id.
 */
export async function acceptPartnerInvite(
  supabase: SupabaseClient,
  inviteId: string
): Promise<string> {
  const { data, error } = await supabase.rpc("accept_partner_invite", {
    invite_id: inviteId,
  });
  if (error) throw inviteError(error.message, "Failed to accept invite");
  if (typeof data !== "string") {
    throw new SaveError("Failed to accept invite", 500);
  }
  return data;
}

/**
 * Decline a pending partner invite via the decline_partner_invite() SQL function
 * (migration 095). Invitees can't write partner_invites directly.
 */
export async function declinePartnerInvite(
  supabase: SupabaseClient,
  inviteId: string
): Promise<void> {
  const { error } = await supabase.rpc("decline_partner_invite", { invite_id: inviteId });
  if (error) throw inviteError(error.message, "Failed to decline invite");
}
