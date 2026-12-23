/** Bot updates run through the real handlers, with Telegram's API stubbed. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase } from "@/lib/test-utils/fake-supabase";

type Sent = { method: string; payload: { text?: string; reply_markup?: { inline_keyboard: { text: string }[][] } } };
const state = vi.hoisted(() => ({ sent: [] as unknown[], client: null as unknown, failSend: "", failMethod: "" }));

vi.mock("grammy", async (original) => {
  const grammy = await original<typeof import("grammy")>();
  class StubbedBot extends grammy.Bot {
    constructor(token: string) {
      super(token);
      this.api.config.use(async (_prev, method, payload) => {
        if (state.failMethod === method) {
          return { ok: false, error_code: 400, description: "stub failure" } as never;
        }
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

import { parsePositiveAmount } from "@/lib/telegram/format";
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

describe("buttons", () => {
  const LONG = "Souvenirs & gifts for the family, friends (all of them) 礼物";
  const A = "00000000-0000-4000-8000-00000000000a";
  const B = "00000000-0000-4000-8000-00000000000b";
  const [FOOD, HOTEL, GIFTS, LOC] = [1, 2, 3, 4].map((n) => `00000000-0000-4000-8000-10000000000${n}`);
  const setup = (chat: number, extra: Record<string, Record<string, unknown>[]> = {}) => {
    const db = createFakeSupabase({
      telegram_links: [{ user_id: "u1", telegram_user_id: chat, telegram_chat_id: chat }],
      travel_trip_budgets: [
        { id: FOOD, user_id: "u1", trip_id: A, sub_category: "Food" },
        { id: GIFTS, user_id: "u1", trip_id: A, sub_category: LONG },
        { id: HOTEL, user_id: "u1", trip_id: B, sub_category: "Hotel" },
      ],
      ...extra,
    });
    state.client = db.client;
    return db;
  };
  const buttonData = () =>
    (state.sent as { payload: { reply_markup?: { inline_keyboard: { callback_data: string }[][] } } }[])
      .flatMap((s) => s.payload.reply_markup?.inline_keyboard.flat() ?? [])
      .map((b) => b.callback_data);

  beforeEach(() => {
    state.sent.length = 0;
    state.failSend = "";
    state.failMethod = "";
    vi.stubEnv("TELEGRAM_BOT_TOKEN", "1:test");
  });

  it("an older trip's category button logs to that trip, however long its name", async () => {
    const db = setup(20);
    await tap(`travel:trip:${A}`, dm(20), 20);
    const gifts = buttonData().find((d) => d.endsWith(GIFTS))!;
    await tap(`travel:trip:${B}`, dm(20), 20);
    expect(buttonData().every((d) => Buffer.byteLength(d) <= 64)).toBe(true);
    await tap(gifts, dm(20), 20);
    expect(db.table("telegram_conversations")[0]).toMatchObject({
      step: "amount", payload: { tripId: A, subCategory: LONG },
    });
  });

  it("refuses a button from before the change, or for someone else's trip", async () => {
    const db = setup(21, {
      travel_trip_budgets: [{ id: FOOD, user_id: "u2", trip_id: A, sub_category: "Food" }],
    });
    await tap("travel:sub:Food", dm(21), 21);
    await tap(`travel:sub:${FOOD}`, dm(21), 21);
    expect(texts()).toEqual(Array(2).fill(expect.stringContaining("out of date")));
    expect(db.table("telegram_conversations")).toEqual([]);
  });

  it("poker locations can have long names", async () => {
    const db = setup(22, {
      poker_locations: [{ id: LOC, user_id: "u1", name: LONG }],
      telegram_conversations: [
        { chat_id: 22, flow: "poker_tour", step: "played_at", payload: { pokerNext: "tournament" } },
      ],
    });
    await tap("poker:played:now", dm(22), 22);
    expect(buttonData()).toContain(`poker:loc:${LOC}`);
    await tap(`poker:loc:${LOC}`, dm(22), 22);
    expect(db.table("telegram_conversations")[0]).toMatchObject({
      step: "currency", payload: { location: LONG },
    });
  });

  it("a tap Telegram considers too old still works", async () => {
    setup(23);
    state.failMethod = "answerCallbackQuery";
    await tap("menu:main", dm(23), 23);
    expect(texts()).toEqual(["What would you like to do?"]);
  });

  it("shows more than ten trips", async () => {
    setup(24, {
      travel_trips: Array.from({ length: 14 }, (_, i) => ({
        ...trip(`T${i}`, "2026-01-01", "2026-01-02"),
      })),
    });
    await tap("travel:year:2026", dm(24), 24);
    expect(buttonData().filter((d) => d.startsWith("travel:trip:"))).toHaveLength(14);
  });
});

describe("failures", () => {
  beforeEach(() => {
    state.sent.length = 0;
    state.failSend = "";
    state.failMethod = "";
    vi.stubEnv("TELEGRAM_BOT_TOKEN", "1:test");
  });
  const code = { code: "ABCDEF", user_id: "u1", expires_at: "2099-01-01" };

  it("a database error isn't reported as not linked", async () => {
    state.client = createFakeSupabase({}, { failOn: () => "db down" }).client;
    await command("/menu", dm(30), 30);
    expect(texts()).toEqual([expect.stringContaining("Something went wrong")]);
  });

  it("a failed re-link keeps every old link and the code", async () => {
    let failing = true;
    const db = createFakeSupabase(
      {
        telegram_links: [
          { user_id: "u1", telegram_user_id: 1, telegram_chat_id: 1 },
          { user_id: "u2", telegram_user_id: 31, telegram_chat_id: 31 },
        ],
        telegram_link_codes: [code],
      },
      { failOn: (op) => (failing && op.kind === "upsert" ? "boom" : null) }
    );
    state.client = db.client;
    const chats = () => db.table("telegram_links").map((l) => [l.user_id, l.telegram_chat_id]);
    await command("/start ABCDEF", dm(31), 31);
    expect(texts()[0]).toContain("Couldn't link");
    expect(chats()).toEqual([["u1", 1], ["u2", 31]]);

    failing = false;
    await command("/start ABCDEF", dm(31), 31);
    expect(chats()).toEqual([["u1", 31]]);
  });

  it("starts up again after Telegram was unreachable", async () => {
    vi.resetModules();
    const fresh = await import("@/lib/telegram/bot");
    state.failMethod = "getMe";
    await expect(fresh.getTelegramBot()).rejects.toThrow();
    state.failMethod = "";
    await expect(fresh.getTelegramBot()).resolves.toBeDefined();
  });

  it.each([
    ["12.50", 12.5], ["$1,234.50", 1234.5], [" $ 12 ", 12], [".5", 0.5], ["1234", 1234],
    ["12,50", null], ["1,23,456", null], ["0x10", null], ["1e5", null], ["12 50", null],
    ["-5", null], ["0", null], ["", null], [".", null],
  ])("reads amount %j as %j", (text, amount) => {
    expect(parsePositiveAmount(text)).toBe(amount);
  });
});
