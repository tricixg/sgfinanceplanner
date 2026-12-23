import type { SupabaseClient } from "@supabase/supabase-js";

export type ConversationState = {
  flow: string;
  step: string;
  payload: Record<string, unknown>;
};

export async function getConversation(
  supabase: SupabaseClient,
  chatId: number
): Promise<ConversationState | null> {
  const { data, error } = await supabase
    .from("telegram_conversations")
    .select("flow, step, payload")
    .eq("chat_id", chatId)
    .maybeSingle();

  if (error) {
    console.error("[telegram] getConversation failed", error.message);
    throw new Error(error.message);
  }
  if (!data) return null;

  return {
    flow: String(data.flow ?? ""),
    step: String(data.step ?? ""),
    payload: (data.payload as Record<string, unknown>) ?? {},
  };
}

export async function setConversation(
  supabase: SupabaseClient,
  chatId: number,
  state: ConversationState
): Promise<void> {
  const { error } = await supabase.from("telegram_conversations").upsert(
    {
      chat_id: chatId,
      flow: state.flow,
      step: state.step,
      payload: state.payload,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "chat_id" }
  );

  if (error) {
    console.error("[telegram] setConversation failed", error.message);
    throw new Error(error.message);
  }
}

/**
 * Takes the conversation out of the table in one statement, so of two taps
 * handled at the same moment only one gets it. Call before saving anything.
 */
export async function claimConversation(
  supabase: SupabaseClient,
  chatId: number,
  step?: string
): Promise<ConversationState | null> {
  let query = supabase.from("telegram_conversations").delete().eq("chat_id", chatId);
  if (step) query = query.eq("step", step);
  const { data, error } = await query.select("flow, step, payload").maybeSingle();
  if (error) {
    console.error("[telegram] claimConversation failed", error.message);
    throw new Error(error.message);
  }
  if (!data) return null;
  return {
    flow: String(data.flow ?? ""),
    step: String(data.step ?? ""),
    payload: (data.payload as Record<string, unknown>) ?? {},
  };
}

export async function clearConversation(
  supabase: SupabaseClient,
  chatId: number
): Promise<void> {
  const { error } = await supabase.from("telegram_conversations").delete().eq("chat_id", chatId);
  if (error) {
    console.error("[telegram] clearConversation failed", error.message);
  }
}
