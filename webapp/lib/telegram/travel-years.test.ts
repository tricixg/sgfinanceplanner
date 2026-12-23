/** The bot's "Travel expense" button, run through the real handlers with Telegram's API stubbed. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase } from "@/lib/test-utils/fake-supabase";

type Sent = { method: string; payload: { text?: string; reply_markup?: { inline_keyboard: { text: string }[][] } } };
const state = vi.hoisted(() => ({ sent: [] as unknown[], client: null as unknown }));

vi.mock("grammy", async (original) => {
  const grammy = await original<typeof import("grammy")>();
  class StubbedBot extends grammy.Bot {
    constructor(token: string) {
      super(token);
      this.api.config.use(async (_prev, method, payload) => {
        if (method === "getMe") {
          return { ok: true, result: { id: 1, is_bot: true, first_name: "b", username: "b" } } as never;
        }
        state.sent.push({ method, payload });
        return { ok: true, result: true } as never;
      });
    }
  }
  return { ...grammy, Bot: StubbedBot };
});
vi.mock("@/lib/telegram/supabase", () => ({ getTelegramSupabase: () => state.client }));

import { getTelegramBot } from "@/lib/telegram/bot";

const trip = (id: string, start: string, end: string, user = "u1") => ({
  id, user_id: user, name: id, start_date: start, end_date: end,
});

async function pressTravel(trips: Record<string, unknown>[]): Promise<Sent["payload"]> {
  state.client = createFakeSupabase({
    telegram_links: [{ user_id: "u1", telegram_user_id: 7, telegram_chat_id: 7 }],
    travel_trips: trips,
  }).client;
  const from = { id: 7, is_bot: false, first_name: "x" };
  const chat = { id: 7, type: "private" as const, first_name: "x" };
  await (await getTelegramBot()).handleUpdate({
    update_id: 1,
    callback_query: {
      id: "1", from, chat_instance: "1", data: "menu:travel",
      message: { message_id: 1, date: 1, chat, text: "menu" },
    },
  } as never);
  return (state.sent as Sent[]).find((s) => s.method === "sendMessage")!.payload;
}

const labels = (p: Sent["payload"]) => p.reply_markup!.inline_keyboard.flat().map((b) => b.text);

describe("travel year picker", () => {
  beforeEach(() => {
    state.sent.length = 0;
    vi.stubEnv("TELEGRAM_BOT_TOKEN", "1:test");
  });

  it("offers every year that has a trip, including future ones, and only the user's own", async () => {
    const p = await pressTravel([
      trip("Perth", "2027-03-01", "2027-03-08"),
      trip("Japan", "2024-04-01", "2024-04-10"),
      trip("Theirs", "2029-01-01", "2029-01-02", "u2"),
    ]);
    expect(labels(p)).toEqual(["2027", "2024", "Cancel"]);
  });

  it("lists both years of a trip over New Year", async () => {
    const p = await pressTravel([trip("NYE", "2026-12-28", "2027-01-03")]);
    expect(labels(p)).toEqual(["2027", "2026", "Cancel"]);
  });

  it("says so when there are no trips", async () => {
    const p = await pressTravel([]);
    expect(p.text).toContain("No trips yet");
  });
});
