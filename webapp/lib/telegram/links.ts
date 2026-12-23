import type { SupabaseClient } from "@supabase/supabase-js";
import { randomBytes } from "crypto";
import { undoWrite } from "@/lib/supabase/check-write";

const CODE_TTL_MS = 10 * 60 * 1000;
const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export type TelegramLink = {
  userId: string;
  telegramUserId: number;
  telegramChatId: number;
  username: string | null;
  linkedAt: string;
};

function generateCode(): string {
  const bytes = randomBytes(6);
  let out = "";
  for (let i = 0; i < 6; i++) {
    out += CODE_CHARS[bytes[i]! % CODE_CHARS.length];
  }
  return out;
}

export async function createLinkCode(
  supabase: SupabaseClient,
  userId: string
): Promise<{ code: string; expiresAt: string }> {
  const code = generateCode();
  const expiresAt = new Date(Date.now() + CODE_TTL_MS).toISOString();

  const { error } = await supabase.from("telegram_link_codes").insert({
    code,
    user_id: userId,
    expires_at: expiresAt,
  });

  if (error) {
    console.error("[telegram] createLinkCode failed", error.message);
    throw new Error(error.message);
  }

  console.info("[telegram] link code created", { userId });
  return { code, expiresAt };
}

const LINK_FAILED = "Couldn't link your account. Please try the code again in a moment.";

/**
 * Points the user's link at this Telegram account, taking it from any other app
 * account that had it. Returns an error message, with the old links still in place.
 */
async function replaceLink(
  supabase: SupabaseClient,
  link: {
    user_id: string;
    telegram_user_id: number;
    telegram_chat_id: number;
    username: string | null;
    linked_at: string;
  }
): Promise<string | null> {
  const { data: taken, error: delErr } = await supabase
    .from("telegram_links")
    .delete()
    .neq("user_id", link.user_id)
    .or(
      `telegram_user_id.eq.${link.telegram_user_id},telegram_chat_id.eq.${link.telegram_chat_id}`
    )
    .select("*");
  if (delErr) return delErr.message;

  // Overwrites the user's own link in place, so a failure leaves it as it was.
  const { error } = await supabase.from("telegram_links").upsert(link, { onConflict: "user_id" });
  if (!error) return null;
  if (taken?.length) {
    const { error: undoErr } = await supabase.from("telegram_links").insert(taken);
    if (undoErr) console.error("[telegram] restoring link failed", undoErr.message);
  }
  return error.message;
}

export async function consumeLinkCode(
  supabase: SupabaseClient,
  code: string,
  telegramUserId: number,
  telegramChatId: number,
  username: string | null
): Promise<{ ok: true; userId: string } | { ok: false; error: string }> {
  const normalized = code.trim().toUpperCase();
  if (!normalized) {
    return { ok: false, error: "Invalid link code" };
  }

  const { data: row, error } = await supabase
    .from("telegram_link_codes")
    .select("*")
    .eq("code", normalized)
    .maybeSingle();

  if (error) {
    console.error("[telegram] consumeLinkCode lookup failed", error.message);
    return { ok: false, error: LINK_FAILED };
  }
  if (!row) {
    return { ok: false, error: "Code not found or expired" };
  }
  if (row.used_at) {
    return { ok: false, error: "Code already used" };
  }
  if (new Date(String(row.expires_at)).getTime() < Date.now()) {
    return { ok: false, error: "Code expired — generate a new one in the app" };
  }

  const userId = String(row.user_id);

  // One statement, so two people sending the same code can't both use it.
  const { data: claimed, error: markErr } = await supabase
    .from("telegram_link_codes")
    .update({ used_at: new Date().toISOString() })
    .eq("code", normalized)
    .is("used_at", null)
    .select("code")
    .maybeSingle();

  if (markErr) {
    console.error("[telegram] consumeLinkCode claim failed", markErr.message);
    return { ok: false, error: LINK_FAILED };
  }
  if (!claimed) return { ok: false, error: "Code already used" };

  const linkErr = await replaceLink(supabase, {
    user_id: userId,
    telegram_user_id: telegramUserId,
    telegram_chat_id: telegramChatId,
    username,
    linked_at: new Date().toISOString(),
  });
  if (linkErr) {
    console.error("[telegram] link save failed", linkErr);
    // Nothing was linked, so the code can be sent again.
    await undoWrite(
      "telegram",
      supabase.from("telegram_link_codes").update({ used_at: null }).eq("code", normalized)
    );
    return { ok: false, error: LINK_FAILED };
  }

  console.info("[telegram] account linked", {
    userId,
  });
  return { ok: true, userId };
}

/** Makes a code unusable, e.g. after it was posted where other people can read it. */
export async function revokeLinkCode(supabase: SupabaseClient, code: string): Promise<void> {
  const { error } = await supabase
    .from("telegram_link_codes")
    .update({ used_at: new Date().toISOString() })
    .eq("code", code.trim().toUpperCase());
  if (error) console.error("[telegram] revokeLinkCode failed", error.message);
}

export async function getLinkByChatId(
  supabase: SupabaseClient,
  chatId: number
): Promise<TelegramLink | null> {
  const { data, error } = await supabase
    .from("telegram_links")
    .select("*")
    .eq("telegram_chat_id", chatId)
    .maybeSingle();

  if (error) {
    console.error("[telegram] getLinkByChatId failed", error.message);
    throw new Error("Couldn't check your Telegram link.");
  }
  if (!data) return null;

  return {
    userId: String(data.user_id),
    telegramUserId: Number(data.telegram_user_id),
    telegramChatId: Number(data.telegram_chat_id),
    username: data.username ? String(data.username) : null,
    linkedAt: String(data.linked_at),
  };
}

export async function getLinkByUserId(
  supabase: SupabaseClient,
  userId: string
): Promise<TelegramLink | null> {
  const { data, error } = await supabase
    .from("telegram_links")
    .select("*")
    .eq("user_id", userId)
    .maybeSingle();

  if (error) {
    console.error("[telegram] getLinkByUserId failed", error.message);
    throw new Error("Couldn't check your Telegram link.");
  }
  if (!data) return null;

  return {
    userId: String(data.user_id),
    telegramUserId: Number(data.telegram_user_id),
    telegramChatId: Number(data.telegram_chat_id),
    username: data.username ? String(data.username) : null,
    linkedAt: String(data.linked_at),
  };
}

export async function deleteLinkByUserId(
  supabase: SupabaseClient,
  userId: string
): Promise<void> {
  const { error } = await supabase.from("telegram_links").delete().eq("user_id", userId);
  if (error) {
    console.error("[telegram] deleteLinkByUserId failed", error.message);
    throw new Error(error.message);
  }
  console.info("[telegram] link removed", { userId });
}
