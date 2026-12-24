import { expect, it } from "vitest";
import { buildRecurringRows } from "@/lib/recurring/build-rows";
import { loadRecurringSubscriptions, saveRecurringSubscriptions } from "@/lib/recurring/load";
import { createFakeSupabase } from "@/lib/test-utils/fake-supabase";

it("keeps a subscription's payment type through save and load, and prefills its payments", async () => {
  const f = createFakeSupabase({ recurring_subscriptions: [] });
  await saveRecurringSubscriptions(f.client, "u1", [
    { name: "Spotify", amount: 11.98, notes: "", paymentChannel: "online" },
    { name: "Gym", amount: 90, notes: "" },
    { name: "Bad", amount: 1, notes: "", paymentChannel: "cash" as never },
  ]);
  const subs = await loadRecurringSubscriptions(f.client, "u1");
  // The fake may not assign ids; rows need one.
  const withIds = subs.map((s, i) => ({ ...s, id: `s${i}` }));
  const rows = buildRecurringRows("2026-12", [], [], [], withIds, [], [], new Map());
  expect(rows.map((r) => [r.name, r.defaultPaymentChannel])).toEqual([
    ["Spotify", "online"],
    ["Gym", null],
    ["Bad", null],
  ]);
});
