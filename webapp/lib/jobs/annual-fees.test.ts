import { describe, expect, it, vi } from "vitest";
import { reminderText, runAnnualFeeReminders } from "@/lib/jobs/annual-fees";
import { createFakeSupabase } from "@/lib/test-utils/fake-supabase";
import type { SendResult } from "@/lib/telegram/send";

const cardRow = (id: string, user: string, o = {}) => ({
  id,
  user_id: user,
  name: `Card ${id}`,
  statement_day: 13,
  annual_fee: 196.2,
  approved_on: "2025-06-15",
  ...o,
});
const seed = () => ({
  credit_cards: [cardRow("a", "u1"), cardRow("b", "u1"), cardRow("c", "u2"), cardRow("d", "u3")],
  card_annual_fees: [],
  telegram_links: [
    { user_id: "u1", telegram_chat_id: 11 },
    { user_id: "u2", telegram_chat_id: 22 },
  ],
});
const sender = (result: SendResult = "sent") => vi.fn<(chatId: number, text: string) => Promise<SendResult>>(async () => result);

describe("runAnnualFeeReminders", () => {
  it("sends one message per linked user, once", async () => {
    const f = createFakeSupabase(seed());
    const send = sender();
    expect(await runAnnualFeeReminders(f.client, "2026-05-16", send)).toEqual({
      usersDue: 2,
      remindersSent: 3,
      blockedUsers: 0,
      failedUsers: 0,
    });
    expect(send.mock.calls.map((c) => c[0])).toEqual([11, 22]);
    expect(send.mock.calls[0]![1]).toContain("Card a");
    expect(send.mock.calls[0]![1]).toContain("Card b");
    expect(send.mock.calls[0]![1]).not.toContain("Card c");

    await runAnnualFeeReminders(f.client, "2026-05-16", send);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it.each(["failed", "blocked"] as const)("tries again next time when the send is %s", async (result) => {
    const f = createFakeSupabase(seed());
    const summary = await runAnnualFeeReminders(f.client, "2026-05-16", sender(result));
    expect(summary).toMatchObject({
      remindersSent: 0,
      failedUsers: result === "failed" ? 2 : 0,
      blockedUsers: result === "blocked" ? 2 : 0,
    });
    const retry = sender();
    await runAnnualFeeReminders(f.client, "2026-05-17", retry);
    expect(retry).toHaveBeenCalledTimes(2);
  });

  it("still reminds other users when one user's rows can't be saved", async () => {
    const f = createFakeSupabase(seed(), {
      failOn: (op) =>
        op.kind === "upsert" && (op.payload as { user_id?: string }).user_id === "u1" ? "boom" : null,
    });
    const send = sender();
    const summary = await runAnnualFeeReminders(f.client, "2026-05-16", send);
    expect(summary).toMatchObject({ failedUsers: 1, remindersSent: 1 });
    expect(send.mock.calls.map((c) => c[0])).toEqual([22]);
  });

  it("says what to do in the check message", () => {
    const text = reminderText([
      {
        kind: "check",
        card: {
          id: "a", name: "My Card", hidden: false, statementDay: 13, annualFee: 196.2, approvedOn: "2025-06-15",
          estimated: true, catalogFee: null, waiverNote: "Ask nicely.", records: [],
        },
        cycle: { cycleNo: 1, dueOn: "2026-06-15", headsUpOn: "2026-05-16", checkOn: "2026-07-15", phase: "check", record: null },
      },
    ]);
    expect(text).toContain("My Card: check your latest statement");
    expect(text).toContain("S$196.20 annual fee was due around 15 Jun 2026");
    expect(text).toContain("Ask nicely.");
  });
});
