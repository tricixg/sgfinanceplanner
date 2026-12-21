import { fetchJson } from "@/lib/fetch-json";
import { dispatchDomainEvent } from "@/lib/events/domain-events";
import { prefillSpentAt } from "@/lib/recurring/prefill";

/** Deduction date for a month, or the 1st when there is no deduction day. */
export function defaultMarkedPaidOn(dueMonth: string, deductionDay: number | null): string {
  return deductionDay ? prefillSpentAt(dueMonth, deductionDay) : `${dueMonth}-01`;
}

/** Marks an instalment paid without a transaction (`paidOn`), or clears the mark (null). */
export async function setInstalmentMarkedPaid(id: string, paidOn: string | null): Promise<void> {
  const { res, data } = await fetchJson<{ error?: string }>(`/api/tax/instalments/${id}`, {
    method: "PATCH",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ markedPaidOn: paidOn }),
  });
  if (!res.ok) throw new Error(data.error ?? "Failed to update");
  console.info("[tax] instalment marked paid", { id, paidOn });
  dispatchDomainEvent(["tax:changed", "recurring:changed"]);
}
