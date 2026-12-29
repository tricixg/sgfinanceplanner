"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { DecimalInput } from "@/components/DecimalInput";
import { LoadErrorCallout } from "@/components/app/LoadErrorCallout";
import { fmtCardDate } from "@/components/credit-cards/card-ui";
import { useDomainEvent } from "@/hooks/useDomainEvent";
import {
  FEE_OUTCOMES,
  WAIVER_METHODS,
  feeCycles,
  type FeeCard,
  type FeeCycle,
  type FeeOutcome,
  type FeePhase,
  type FeeResult,
  type FeeSettings,
  type WaiverMethod,
} from "@/lib/cards/annual-fee";
import { dispatchDomainEvent } from "@/lib/events/domain-events";
import { fetchJson } from "@/lib/fetch-json";
import { fmt2 } from "@/lib/finance/helpers";
import { sgtTodayYmd } from "@/lib/time/sgt";
import { errorMessage, notifySaveFailed } from "@/lib/ui/notify";

const PHASE: Record<FeePhase, { label: string; tone: string }> = {
  upcoming: { label: "Upcoming", tone: "" },
  due_soon: { label: "Due soon", tone: "t-soon" },
  check: { label: "Check statement", tone: "t-end" },
  not_recorded: { label: "Not recorded", tone: "" },
  waived: { label: "Waived", tone: "t-live" },
  paid: { label: "Paid", tone: "" },
  cancelled: { label: "Card cancelled", tone: "" },
};

/** Resolves true when saved; on failure the form stays open. */
type Save = (cardId: string, method: "PATCH" | "PUT", body: object) => Promise<boolean>;

function FormButtons({ saving, onCancel }: { saving: boolean; onCancel: () => void }) {
  return (
    <div className="toolbar">
      <button type="submit" className="btn sm" disabled={saving}>
        {saving ? "Saving…" : "Save"}
      </button>
      <button type="button" className="btn ghost sm" disabled={saving} onClick={onCancel}>
        Cancel
      </button>
    </div>
  );
}

function SettingsForm({
  card,
  today,
  saving,
  onSave,
  onCancel,
}: {
  card: FeeCard;
  today: string;
  saving: boolean;
  onSave: (s: FeeSettings) => void;
  onCancel: () => void;
}) {
  const [annualFee, setAnnualFee] = useState(card.annualFee ?? card.catalogFee ?? 0);
  const [approvedOn, setApprovedOn] = useState(card.approvedOn ?? "");
  const [estimated, setEstimated] = useState(card.estimated);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSave({ annualFee, approvedOn: approvedOn || null, estimated });
      }}
    >
      <div className="ilp-edit-grid">
        <label>
          Annual fee incl. GST (0 if none)
          <DecimalInput value={annualFee} min={0} step={0.01} onChange={setAnnualFee} />
        </label>
        <label>
          Card approved on
          <input
            type="date"
            max={today}
            required={annualFee > 0}
            value={approvedOn}
            onChange={(e) => setApprovedOn(e.target.value)}
          />
        </label>
      </div>
      <label className="insurance-ended">
        <input
          type="checkbox"
          checked={estimated}
          onChange={(e) => setEstimated(e.target.checked)}
        />
        The date is my best guess
      </label>
      <FormButtons saving={saving} onCancel={onCancel} />
    </form>
  );
}

function ResultForm({
  card,
  cycle,
  saving,
  onSave,
  onCancel,
}: {
  card: FeeCard;
  cycle: FeeCycle;
  saving: boolean;
  onSave: (r: FeeResult) => void;
  onCancel: () => void;
}) {
  const { record, cycleNo } = cycle;
  const [status, setStatus] = useState<FeeOutcome | "">(record?.status ?? "waived");
  const [method, setMethod] = useState<WaiverMethod>(record?.waiverMethod ?? "request");
  const [amount, setAmount] = useState(record?.amount ?? card.annualFee ?? 0);
  const [note, setNote] = useState(record?.note ?? "");
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSave({
          cycleNo,
          status: status || null,
          amount: status === "paid" ? amount : null,
          waiverMethod: status === "waived" ? method : null,
          note,
        });
      }}
    >
      <p className="note">Fee due {fmtCardDate(cycle.dueOn)}</p>
      <div className="ilp-edit-grid">
        <label>
          Result
          <select value={status} onChange={(e) => setStatus(e.target.value as FeeOutcome | "")}>
            {Object.entries(FEE_OUTCOMES).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
            {record?.status ? <option value="">Clear this result</option> : null}
          </select>
        </label>
        {status === "waived" ? (
          <label>
            How
            <select value={method} onChange={(e) => setMethod(e.target.value as WaiverMethod)}>
              {Object.entries(WAIVER_METHODS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        {status === "paid" ? (
          <label>
            Amount paid
            <DecimalInput value={amount} min={0} step={0.01} onChange={setAmount} />
          </label>
        ) : null}
        {status ? (
          <label>
            Note (optional)
            <input type="text" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
        ) : null}
      </div>
      {status === "cancelled" ? (
        <p className="note">
          Reminders for this card stop. Its statements and spending history are kept.
        </p>
      ) : null}
      <FormButtons saving={saving} onCancel={onCancel} />
    </form>
  );
}

function PhaseTag({ phase }: { phase: FeePhase }) {
  return <span className={`tag ${PHASE[phase].tone}`}>{PHASE[phase].label}</span>;
}

export function AnnualFeeRow({ card, today, save }: { card: FeeCard; today: string; save: Save }) {
  /** "settings", or the fee year whose result is being entered. */
  const [open, setOpen] = useState<"settings" | number | null>(null);
  const [saving, setSaving] = useState(false);
  const { current, past } = feeCycles(card, today);
  const about = card.estimated ? "around " : "";
  const needsSetup = card.annualFee == null || (card.annualFee > 0 && !card.approvedOn);

  const submit = async (method: "PATCH" | "PUT", body: object) => {
    setSaving(true);
    try {
      if (await save(card.id, method, body)) setOpen(null);
    } finally {
      setSaving(false);
    }
  };

  const editing = [current, ...past].find((c) => c?.cycleNo === open);

  return (
    <div className="annual-fee">
      <div className="annual-fee-head">
        <div>
          <b>{card.name}</b>
          {card.hidden ? <span className="note"> (hidden)</span> : null}{" "}
          {current ? <PhaseTag phase={current.phase} /> : null}
          <div className="note">
            {needsSetup
              ? "Add the fee and approval date to get reminders."
              : current
                ? `${fmt2(card.annualFee ?? 0)} due ${about}${fmtCardDate(current.dueOn)}`
                : card.annualFee === 0
                  ? "No annual fee"
                  : "Card cancelled, no more reminders"}
          </div>
          {current?.phase === "check" ? (
            <div className="note">Did it show on your latest statement? Record what happened.</div>
          ) : null}
          {current && card.waiverNote ? <div className="note">{card.waiverNote}</div> : null}
        </div>
        <div className="toolbar">
          {current ? (
            <button
              type="button"
              className={`btn sm ${current.phase === "check" ? "" : "ghost"}`}
              disabled={saving}
              onClick={() => setOpen(current.cycleNo)}
            >
              Record result
            </button>
          ) : null}
          <button
            type="button"
            className="btn ghost sm"
            disabled={saving}
            onClick={() => setOpen("settings")}
          >
            {needsSetup ? "Set up" : "Edit"}
          </button>
        </div>
      </div>
      {past.map((c) => (
        <div key={c.cycleNo} className="note annual-fee-past">
          <span>
            {fmtCardDate(c.dueOn)}: {PHASE[c.phase].label}
            {c.record?.status === "paid" ? ` ${fmt2(c.record.amount ?? 0)}` : ""}
            {c.record?.waiverMethod ? ` (${WAIVER_METHODS[c.record.waiverMethod].toLowerCase()})` : ""}
            {c.record?.note ? ` · ${c.record.note}` : ""}
          </span>
          <button
            type="button"
            className="btn ghost sm"
            disabled={saving}
            aria-label={`${c.record?.status ? "Change" : "Record"} ${card.name} fee due ${fmtCardDate(c.dueOn)}`}
            onClick={() => setOpen(c.cycleNo)}
          >
            {c.record?.status ? "Change" : "Record"}
          </button>
        </div>
      ))}
      {open === "settings" ? (
        <SettingsForm
          card={card}
          today={today}
          saving={saving}
          onSave={(s) => void submit("PATCH", s)}
          onCancel={() => setOpen(null)}
        />
      ) : null}
      {editing ? (
        <ResultForm
          key={editing.cycleNo}
          card={card}
          cycle={editing}
          saving={saving}
          onSave={(r) => void submit("PUT", r)}
          onCancel={() => setOpen(null)}
        />
      ) : null}
    </div>
  );
}

/** Soonest fee first, then cards to set up, then cards with nothing coming. */
export function sortFeeCards(cards: FeeCard[], today: string): FeeCard[] {
  const key = (c: FeeCard) =>
    feeCycles(c, today).current?.dueOn ?? (c.annualFee === 0 || c.approvedOn ? "9999-2" : "9999-1");
  return [...cards].sort((a, b) => key(a).localeCompare(key(b)));
}

/** When each card's annual fee is due, and what happened to it each year. */
export function CardAnnualFees() {
  const [cards, setCards] = useState<FeeCard[] | null>(null);
  const [telegramLinked, setTelegramLinked] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const { res, data } = await fetchJson<{
        cards?: FeeCard[];
        telegramLinked?: boolean;
        error?: string;
      }>("/api/credit-cards/annual-fees", { credentials: "include" });
      if (!res.ok) throw new Error(data.error ?? "Couldn't load your annual fees.");
      setCards(data.cards ?? []);
      setTelegramLinked(data.telegramLinked === true);
      setLoadError(null);
    } catch (e) {
      console.error("[CardAnnualFees] load failed", e);
      setLoadError(errorMessage(e, "Couldn't load your annual fees."));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useDomainEvent("cards:changed", () => void load());

  const save: Save = async (cardId, method, body) => {
    try {
      const { res, data } = await fetchJson<{ error?: string }>(
        `/api/credit-cards/annual-fees/${cardId}`,
        {
          method,
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }
      );
      if (!res.ok) throw new Error(data.error ?? "Couldn't save the annual fee.");
    } catch (e) {
      console.error("[CardAnnualFees] save failed", e);
      notifySaveFailed("the annual fee", e);
      return false;
    }
    await load();
    dispatchDomainEvent("cards:changed");
    return true;
  };

  const today = sgtTodayYmd();
  return (
    <>
      <div className="section-head">
        <h2>Annual fees</h2>
      </div>
      {loadError ? (
        <LoadErrorCallout
          title="Couldn’t load your annual fees."
          message={loadError}
          onRetry={() => void load()}
        >
          Nothing has been changed.
        </LoadErrorCallout>
      ) : cards === null ? (
        <p className="note">Loading annual fees…</p>
      ) : cards.length === 0 ? (
        <p className="note">Add a card below to track its annual fee.</p>
      ) : (
        <>
          <p className="note" style={{ marginBottom: 8 }}>
            Assumes the first year is free.{" "}
            {telegramLinked ? (
              "Telegram reminds you 30 days before a fee, and again once the statement it should be on has closed."
            ) : (
              <>
                To get reminders, link Telegram on the <Link href="/me">Me page</Link>.
              </>
            )}
          </p>
          <div className="card">
            {sortFeeCards(cards, today).map((c) => (
              <AnnualFeeRow key={c.id} card={c} today={today} save={save} />
            ))}
          </div>
        </>
      )}
    </>
  );
}
