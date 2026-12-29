import { getTelegramBotToken } from "@/lib/telegram/config";

/** `blocked`: the person stopped the bot or deleted the chat, so retrying won't help. */
export type SendResult = "sent" | "blocked" | "failed";

/** Sends one plain-text message outside a conversation. Never throws; never logs the chat id. */
export async function sendTelegramText(
  chatId: number,
  text: string,
  fetchImpl: typeof fetch = fetch
): Promise<SendResult> {
  const token = getTelegramBotToken();
  if (!token) return "failed";
  try {
    const res = await fetchImpl(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text }),
      signal: AbortSignal.timeout(5000),
    });
    if (res.ok) return "sent";
    console.warn(`[telegram] message not delivered (HTTP ${res.status})`);
    return res.status === 403 ? "blocked" : "failed";
  } catch (e) {
    console.warn(`[telegram] message not delivered (${e instanceof Error ? e.name : "Error"})`);
    return "failed";
  }
}
