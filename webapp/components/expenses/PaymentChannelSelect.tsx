import {
  isPaymentChannel,
  PAYMENT_CHANNEL_LABELS,
  PAYMENT_CHANNELS,
  type PaymentChannel,
} from "@/lib/expenses/payment-channel";

type Props = {
  value: PaymentChannel | null;
  onChange: (value: PaymentChannel | null) => void;
  disabled?: boolean;
};

/** How a card expense was paid; feeds the reward caps on the Credit Cards page. */
export function PaymentChannelSelect({ value, onChange, disabled }: Props) {
  return (
    <select
      value={value ?? ""}
      disabled={disabled}
      onChange={(e) => onChange(isPaymentChannel(e.target.value) ? e.target.value : null)}
      aria-label="Payment type"
    >
      <option value="">Not set</option>
      {PAYMENT_CHANNELS.map((c) => (
        <option key={c} value={c}>
          {PAYMENT_CHANNEL_LABELS[c]}
        </option>
      ))}
    </select>
  );
}
