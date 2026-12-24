import type { AutoCategory } from "@/lib/expenses/auto-category-ids";
import type { ExpenseEntrySource } from "@/lib/expenses/entry-source";

/** How a card expense was paid (expenses.payment_channel, migrations 091 and 106). */
export const PAYMENT_CHANNELS = ["contactless", "online", "singtel", "other"] as const;

export type PaymentChannel = (typeof PAYMENT_CHANNELS)[number];

export const PAYMENT_CHANNEL_LABELS: Record<PaymentChannel, string> = {
  contactless: "Contactless",
  online: "Online",
  // Only the Singtel-UOB card has a cap for it.
  singtel: "Singtel bill (Singtel-UOB)",
  other: "Other",
};

export function isPaymentChannel(value: unknown): value is PaymentChannel {
  return PAYMENT_CHANNELS.includes(value as PaymentChannel);
}

/** The channel that counts: the one set, else contactless for an Apple Pay tap, else null (untagged). */
export function effectivePaymentChannel(expense: {
  paymentChannel?: PaymentChannel | null;
  entrySource?: ExpenseEntrySource;
}): PaymentChannel | null {
  return expense.paymentChannel ?? (expense.entrySource === "apple_pay" ? "contactless" : null);
}

/**
 * Whether to ask for a payment type. Insurance, ILP, loan, recurring invest and
 * BNPL payments are never asked: they count toward a minimum spend, not a cap.
 */
export function asksPaymentChannel(autoCategory: AutoCategory | null): boolean {
  return autoCategory === null || autoCategory === "subscription";
}
