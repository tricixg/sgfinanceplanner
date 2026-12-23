/** Bot updates run through the real handlers, with Telegram's API stubbed. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase } from "@/lib/test-utils/fake-supabase";

type Sent = { method: string; payload: { text?: string; reply_markup?: { inline_keyboard: { text: string }[][] } } };
const state = vi.hoisted(() => ({ sent: [] as unknown[], client: null as unknown, failSend: "" }));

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
        if (state.failSend && String((payload as { text?: string }).text).includes(state.failSend)) {
          return { ok: false, error_code: 400, description: "stub failure" } as never;
        }
        return { ok: true, result: true } as never;
      });
    }
  }
  return { ...grammy, Bot: StubbedBot };
});
vi.mock("@/lib/telegram/supabase", () => ({ getTelegramSupabase: () => state.client }));

vi.mock("@/lib/telegram/accounts", async (original) => ({
  ...(await original<object>()),
  loadAccountPickerOptions: vi.fn(async () => []),
}));
vi.mock("@/lib/telegram/budget", async (original) => ({
  ...(await original<object>()),
  loadMonthBudgetSummary: vi.fn(),
}));

import { loadMonthBudgetSummary } from "@/lib/telegram/budget";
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

const from = (id: number) => ({ id, is_bot: false, first_name: "x" });
const group = { id: -50, type: "group", title: "Friends" };
const dm = (id: number) => ({ id, type: "private", first_name: "x" });
const send = async (update: object) =>
  (await getTelegramBot()).handleUpdate({ update_id: 1, ...update } as never);
const tap = (data: string, chat: object, user: number) =>
  send({
    callback_query: {
      id: "1", from: from(user), chat_instance: "1", data,
      message: { message_id: 1, date: 1, chat, text: "m" },
    },
  });
const command = (text: string, chat: object, user: number) =>
  send({
    message: {
      message_id: 1, date: 1, chat, from: from(user), text,
      entities: [{ type: "bot_command", offset: 0, length: text.split(" ")[0].length }],
    },
  });
const texts = () =>
  (state.sent as Sent[]).filter((s) => s.method === "sendMessage").map((s) => s.payload.text ?? "");

describe("saving", () => {
  const setup = (step: string) => {
    const db = createFakeSupabase({
      telegram_links: [{ user_id: "u1", telegram_user_id: 8, telegram_chat_id: 8 }],
      budget_lines: [{ id: "b1", user_id: "u1", category: "Food", line_type: "spend" }],
      telegram_conversations: [
        { chat_id: 8, flow: "expense", step, payload: { budgetLineId: "b1", amount: 5, note: "" } },
      ],
    });
    state.client = db.client;
    return db;
  };
  beforeEach(() => {
    state.sent.length = 0;
    state.failSend = "";
    vi.stubEnv("TELEGRAM_BOT_TOKEN", "1:test");
    vi.mocked(loadMonthBudgetSummary).mockReset().mockRejectedValue(new Error("timeout"));
  });

  it.each([
    ["account button", "account", "acct:none"],
    ["skip note with no accounts to pick", "note", "note:skip"],
  ])("a double tap saves once: %s", async (_name, step, data) => {
    const db = setup(step);
    await Promise.all([tap(data, dm(8), 8), tap(data, dm(8), 8)]);
    expect(db.table("expenses")).toHaveLength(1);
  });

  it("reports success when only the remaining budget can't be loaded", async () => {
    const db = setup("account");
    await tap("acct:none", dm(8), 8);
    expect(db.table("expenses")).toHaveLength(1);
    expect(texts().some((t) => t.startsWith("Logged ") && !t.includes("left"))).toBe(true);
    expect(texts().some((t) => t.startsWith("Failed"))).toBe(false);
  });

  it("doesn't say Failed when the confirmation message can't be sent", async () => {
    const db = setup("account");
    state.failSend = "Logged";
    await tap("acct:none", dm(8), 8);
    expect(db.table("expenses")).toHaveLength(1);
    expect(texts().some((t) => t.startsWith("Failed"))).toBe(false);
  });
});

describe("group chats", () => {
  beforeEach(() => {
    state.sent.length = 0;
    state.failSend = "";
    vi.stubEnv("TELEGRAM_BOT_TOKEN", "1:test");
  });

  it("won't link a group, and the code posted there stops working", async () => {
    const db = createFakeSupabase({
      telegram_link_codes: [{ code: "ABCDEF", user_id: "u1", expires_at: "2099-01-01" }],
    });
    state.client = db.client;
    await command("/start ABCDEF", group, 9);
    expect(texts()[0]).toContain("private chat");
    await command("/start ABCDEF", dm(10), 10);
    expect(texts()[1]).toBe("Code already used");
    expect(db.table("telegram_links")).toEqual([]);
  });

  it("gives no access through a group linked earlier", async () => {
    const db = createFakeSupabase({
      telegram_links: [{ user_id: "u1", telegram_user_id: 9, telegram_chat_id: -50 }],
    });
    state.client = db.client;
    await command("/budget", group, 11);
    await tap("menu:budget", group, 11);
    expect(texts()).toHaveLength(1);
    expect(texts()[0]).toContain("private chat");
    expect(db.ops).toEqual([]);
  });

  it("still links in a private chat", async () => {
    const db = createFakeSupabase({
      telegram_link_codes: [{ code: "ABCDEF", user_id: "u1", expires_at: "2099-01-01" }],
    });
    state.client = db.client;
    await command("/start ABCDEF", dm(12), 12);
    expect(db.table("telegram_links")).toMatchObject([{ user_id: "u1", telegram_chat_id: 12 }]);
  });
});
