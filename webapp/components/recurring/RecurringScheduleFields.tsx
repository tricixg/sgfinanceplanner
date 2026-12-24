"use client";

import { formatDeductionDayLabel } from "@/lib/recurring/prefill";
import { PaymentChannelSelect } from "@/components/expenses/PaymentChannelSelect";
import type { PaymentChannel } from "@/lib/expenses/payment-channel";
import { useFinancialAccounts } from "@/hooks/useFinancialAccounts";

type Props = {
  deductionDay?: number;
  defaultFinancialAccountId?: string;
  onDeductionDayChange: (day: number | undefined) => void;
  onAccountChange: (accountId: string | undefined) => void;
  /** Pass to also ask how a card is charged (reward caps); disabled unless paid by card. */
  onPaymentChannelChange?: (channel: PaymentChannel | undefined) => void;
  paymentChannel?: PaymentChannel;
  /** Inline layout for editrow grids */
  inline?: boolean;
};

export function RecurringScheduleFields({
  deductionDay,
  defaultFinancialAccountId,
  onDeductionDayChange,
  onAccountChange,
  onPaymentChannelChange,
  paymentChannel,
  inline = false,
}: Props) {
  const { accounts } = useFinancialAccounts();

  const dueSelect = (
    <select
      value={deductionDay ?? ""}
      onChange={(e) => {
        const v = e.target.value;
        onDeductionDayChange(v ? Number(v) : undefined);
      }}
      aria-label="Due day of month"
      title="Day of month this charge typically hits"
    >
      <option value="">Due day</option>
      {Array.from({ length: 31 }, (_, i) => i + 1).map((d) => (
        <option key={d} value={d}>
          {formatDeductionDayLabel(d)}
        </option>
      ))}
    </select>
  );

  const accountSelect = (
    <select
      value={defaultFinancialAccountId ?? ""}
      onChange={(e) => onAccountChange(e.target.value || undefined)}
      aria-label="Default pay-from account"
    >
      <option value="">Pay from…</option>
      {accounts.map((a) => (
        <option key={a.id} value={a.id}>
          {a.name}
        </option>
      ))}
    </select>
  );

  const paysByCard =
    accounts.find((a) => a.id === defaultFinancialAccountId)?.accountType === "credit_card";
  const channelSelect = onPaymentChannelChange ? (
    <PaymentChannelSelect
      value={paysByCard ? paymentChannel ?? null : null}
      disabled={!paysByCard}
      onChange={(channel) => onPaymentChannelChange(channel ?? undefined)}
    />
  ) : null;

  if (inline) {
    return (
      <>
        {dueSelect}
        {accountSelect}
        {channelSelect}
      </>
    );
  }

  return (
    <div className="recurring-schedule-fields">
      <label>
        Due day
        {dueSelect}
      </label>
      <label>
        Pay from
        {accountSelect}
      </label>
      {channelSelect ? (
        <label>
          Payment type
          {channelSelect}
        </label>
      ) : null}
    </div>
  );
}
