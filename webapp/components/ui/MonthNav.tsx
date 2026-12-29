"use client";

import { Icon } from "@/components/ui/Icon";
import { addMonthsYm } from "@/lib/finance/calendar";
import { formatMonthLabel } from "@/lib/finance/helpers";

type Props = {
  /** Month shown, YYYY-MM. */
  ym: string;
  todayYm: string;
  onChange: (ym: string) => void;
  /** Last month that can be opened; unlimited when omitted. */
  maxYm?: string;
  disabled?: boolean;
  /** Why the arrows are off, shown on hover. */
  disabledReason?: string;
};

/** ‹ Month › header for pages that show one month at a time. */
export function MonthNav({ ym, todayYm, onChange, maxYm, disabled = false, disabledReason }: Props) {
  const title = disabled ? disabledReason : undefined;
  return (
    <div className="month-stepper month-nav" role="group" aria-label="Choose month">
      <button
        type="button"
        className="icon-btn month-stepper-btn"
        aria-label="Previous month"
        disabled={disabled}
        title={title}
        onClick={() => onChange(addMonthsYm(ym, -1))}
      >
        <Icon name="chevron-left" />
      </button>
      <h2 className="month-stepper-label" aria-live="polite">
        {formatMonthLabel(ym)}
      </h2>
      <button
        type="button"
        className="icon-btn month-stepper-btn"
        aria-label="Next month"
        disabled={disabled || (maxYm != null && ym >= maxYm)}
        title={title}
        onClick={() => onChange(addMonthsYm(ym, 1))}
      >
        <Icon name="chevron-right" />
      </button>
      {ym !== todayYm ? (
        <button
          type="button"
          className="btn ghost sm month-stepper-today"
          disabled={disabled}
          title={title}
          onClick={() => onChange(todayYm)}
        >
          This month
        </button>
      ) : null}
    </div>
  );
}
