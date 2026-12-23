"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { DecimalInput } from "@/components/DecimalInput";
import { IncludeCheckbox } from "@/components/IncludeCheckbox";
import { Icon } from "@/components/ui/Icon";
import { parseLine, type CashLine } from "@/lib/cash-plan/plan";
import { fmt2 } from "@/lib/finance/helpers";

/** -$5.00 rather than $-5.00. */
export const signed = (n: number) => (n < 0 ? `-${fmt2(-n)}` : fmt2(n));

type LinesProps = {
  title: string;
  lines: CashLine[];
  onChange: (lines: CashLine[]) => void;
  /** Lines may go either way (a +/− button); otherwise every line is a bill. */
  twoWay?: boolean;
  defaultOut: boolean;
  placeholder: string;
  /** Cards whose balance transfer is counted, and the switch for it. */
  withBt?: readonly string[];
  onToggleBt?: (card: string) => void;
};

/** An editable list with a one-box "amount and name" entry at the bottom. */
export function CashLines({ title, lines, onChange, twoWay, defaultOut, placeholder, withBt, onToggleBt }: LinesProps) {
  const [draft, setDraft] = useState("");
  const [invalid, setInvalid] = useState(false);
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
      <h4>{title}</h4>
      {lines.map((l) => {
        const name = l.label || "line";
        return (
          <div key={l.id} className={`cash-plan-row${l.on ? "" : " off"}`}>
            <IncludeCheckbox
              checked={l.on}
              onChange={() => patch(l.id, { on: !l.on })}
              ariaLabel={`Count ${name}`}
            />
            {l.cardKey ? (
              <span className="cash-plan-label">
                {l.label}
                {l.bt && l.card && onToggleBt ? (
                  <label className="cash-plan-bt">
                    <input
                      type="checkbox"
                      checked={!withBt?.includes(l.card)}
                      onChange={() => onToggleBt(l.card!)}
                    />
                    Exclude balance transfer {fmt2(l.bt)}
                  </label>
                ) : null}
              </span>
            ) : (
              <input
                type="text"
                className="cash-plan-label"
                value={l.label}
                placeholder="Name"
                aria-label={`Name of ${name}`}
                onChange={(e) => patch(l.id, { label: e.target.value })}
              />
            )}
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
            {l.cardKey ? (
              <>
                <span className="cash-plan-fixed">{fmt2(l.amount)}</span>
                <Link href="/cards" className="icon-btn" aria-label={`Open ${name} in Credit Cards`}>
                  <Icon name="card" />
                </Link>
              </>
            ) : (
              <>
                <DecimalInput
                  value={l.amount}
                  min={0}
                  step={0.01}
                  aria-label={`Amount of ${name}`}
                  onChange={(amount) => patch(l.id, { amount })}
                />
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={`Remove ${name}`}
                  onClick={() => onChange(lines.filter((x) => x.id !== l.id))}
                >
                  <Icon name="close" />
                </button>
              </>
            )}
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
