"use client";

import { useState, type ReactNode } from "react";
import { DecimalInput } from "@/components/DecimalInput";
import { IncludeCheckbox } from "@/components/IncludeCheckbox";
import { Icon } from "@/components/ui/Icon";
import { lineSums, parseLine, type CashLine } from "@/lib/cash-plan/plan";
import { fmt2, fmtSigned2 } from "@/lib/finance/helpers";

/** -$5.00 rather than $-5.00. */
export const signed = (n: number) => (n < 0 ? `-${fmt2(-n)}` : fmt2(n));

/** The working behind a total, e.g. "$5,000.00 - $1,829.50"; zero amounts are left out. */
export function working(start: number, ...changes: number[]): string | undefined {
  const parts = changes.filter((n) => n !== 0).map((n) => `${n < 0 ? "-" : "+"} ${fmt2(Math.abs(n))}`);
  return parts.length > 0 ? [signed(start), ...parts].join(" ") : undefined;
}

type LinesProps = {
  title: string;
  lines: CashLine[];
  onChange: (lines: CashLine[]) => void;
  /** Lines may go either way (a +/− button); otherwise every line is a bill. */
  twoWay?: boolean;
  defaultOut: boolean;
  placeholder: string;
};

/** An editable list with a one-box "amount and name" entry at the bottom. */
export function CashLines({ title, lines, onChange, twoWay, defaultOut, placeholder }: LinesProps) {
  const [draft, setDraft] = useState("");
  const [invalid, setInvalid] = useState(false);
  const sums = lineSums(lines);
  const patch = (id: string, p: Partial<CashLine>) =>
    onChange(lines.map((l) => (l.id === id ? { ...l, ...p } : l)));

  const add = (text: string) => {
    const rows = text.split(/\r?\n/).filter((r) => r.trim());
    if (rows.length === 0) return;
    const parsed = rows.map((r) => parseLine(r, defaultOut));
    const good = parsed.filter((l): l is CashLine => l !== null);
    const bad = rows.filter((_, i) => parsed[i] === null);
    if (good.length > 0) onChange([...lines, ...good.map((l) => (twoWay ? l : { ...l, out: true }))]);
    // Keep whatever could not be read in the box so it can be fixed.
    setDraft(bad.join(" "));
    setInvalid(bad.length > 0);
  };

  return (
    <div className="cash-plan-group" role="group" aria-label={title}>
      <div className="cash-plan-group-head">
        <h4>{title}</h4>
        <span className="cash-plan-sum">
          {sums.in > 0 && sums.out > 0 ? (
            <small>
              +{fmt2(sums.in)} - {fmt2(sums.out)} =
            </small>
          ) : null}
          <span className={sums.net < 0 ? "neg" : sums.net > 0 ? "pos" : undefined}>
            {fmtSigned2(sums.net)}
          </span>
        </span>
      </div>
      {lines.map((l) => {
        const name = l.label || "line";
        return (
          <div key={l.id} className={`cash-plan-row${l.on ? "" : " off"}`}>
            <IncludeCheckbox
              checked={l.on}
              onChange={() => patch(l.id, { on: !l.on })}
              ariaLabel={`Count ${name}`}
            />
            <input
              type="text"
              className="cash-plan-label"
              value={l.label}
              placeholder="Name"
              aria-label={`Name of ${name}`}
              onChange={(e) =>
                patch(l.id, { label: e.target.value, ...(l.cardKey ? { ownLabel: true } : {}) })
              }
            />
            {twoWay ? (
              <button
                type="button"
                className={`cash-plan-sign ${l.out ? "neg" : "pos"}`}
                aria-label={`${name} is money ${l.out ? "out" : "in"}; switch`}
                onClick={() => patch(l.id, { out: !l.out })}
              >
                {l.out ? "−" : "+"}
              </button>
            ) : (
              <span className="cash-plan-sign neg" aria-hidden>
                −
              </span>
            )}
            <DecimalInput
              value={l.amount}
              min={0}
              step={0.01}
              aria-label={`Amount of ${name}`}
              onChange={(amount) =>
                // Leaving the field reports its value again; only a real change is an edit.
                amount !== l.amount &&
                patch(l.id, { amount, ...(l.cardKey ? { ownAmount: true } : {}) })
              }
            />
            <button
              type="button"
              className="icon-btn"
              aria-label={`Remove ${name}`}
              onClick={() => onChange(lines.filter((x) => x.id !== l.id))}
            >
              <Icon name="close" />
            </button>
            {l.ownAmount && l.cardAmount != null && l.cardAmount !== l.amount ? (
              <button
                type="button"
                className="cash-plan-reset"
                onClick={() => patch(l.id, { amount: l.cardAmount, ownAmount: false })}
              >
                Use card amount {fmt2(l.cardAmount)}
              </button>
            ) : null}
          </div>
        );
      })}
      <form
        className="cash-plan-add"
        onSubmit={(e) => {
          e.preventDefault();
          add(draft);
        }}
      >
        <input
          type="text"
          value={draft}
          placeholder={placeholder}
          aria-label={`Add to ${title}`}
          aria-invalid={invalid}
          onChange={(e) => {
            setDraft(e.target.value);
            setInvalid(false);
          }}
          onPaste={(e) => {
            const text = e.clipboardData.getData("text");
            if (!/\n/.test(text.trim())) return;
            e.preventDefault();
            add(text);
          }}
        />
        <button type="submit" className="btn ghost sm" disabled={!draft.trim()}>
          Add
        </button>
      </form>
      {invalid ? (
        <p className="note neg" role="alert">
          Include an amount, e.g. {placeholder}
        </p>
      ) : null}
    </div>
  );
}

export function CashTotal({
  label,
  value,
  strong,
  note,
}: {
  label: string;
  value: number;
  strong?: boolean;
  note?: ReactNode;
}) {
  return (
    <div className={`cash-plan-total${strong ? " strong" : ""}`}>
      <span>
        {label}
        {note ? <small>{note}</small> : null}
      </span>
      <span className={value < 0 ? "neg" : strong ? "pos" : undefined}>{signed(value)}</span>
    </div>
  );
}
