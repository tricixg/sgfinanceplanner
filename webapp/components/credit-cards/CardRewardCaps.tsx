"use client";

import { useCallback, useEffect, useState } from "react";
import { LoadErrorCallout } from "@/components/app/LoadErrorCallout";
import { fmtCardDate } from "@/components/credit-cards/card-ui";
import { PaymentChannelSelect } from "@/components/expenses/PaymentChannelSelect";
import { useDomainEvent } from "@/hooks/useDomainEvent";
import type { CapBucketStatus, CardCapStatus } from "@/lib/cards/reward-caps";
import { dispatchDomainEvent } from "@/lib/events/domain-events";
import type { PaymentChannel } from "@/lib/expenses/payment-channel";
import { fetchJson } from "@/lib/fetch-json";
import { fmt2 } from "@/lib/finance/helpers";
import { errorMessage } from "@/lib/ui/notify";

/** Share of a cap at which its bar turns to a warning. */
const NEAR_CAP = 0.8;

function Bar({ label, value, max, tone }: { label: string; value: number; max: number; tone: string }) {
  return (
    <div
      className={`progress ${tone}`}
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={Math.min(value, max)}
    >
      {value > 0 ? <i style={{ width: `${Math.min(100, (value / max) * 100)}%` }} /> : null}
    </div>
  );
}

function BucketRow({ bucket, minSpend }: { bucket: CapBucketStatus; minSpend: CardCapStatus["minSpend"] }) {
  const { spent, cap, remaining, cashback } = bucket;
  const reached = spent >= cap;
  const over = spent - cap;
  return (
    <div className="reward-cap-row">
      <div className="reward-cap-line">
        <span>{bucket.label}</span>
        <span>
          <b>{fmt2(spent)}</b> / {fmt2(cap)}
        </span>
      </div>
      <Bar
        label={bucket.label}
        value={spent}
        max={cap}
        tone={reached ? "over" : spent >= cap * NEAR_CAP ? "warn" : ""}
      />
      <div className="note">
        {reached
          ? `Cap reached${over >= 0.01 ? ` · ${fmt2(over)} over` : ""}`
          : `${fmt2(remaining)} left`}
        {cashback
          ? ` · ${fmt2(cashback.earned)} of ${fmt2(cashback.max)} cashback${
              minSpend && !minSpend.met ? `, once ${fmt2(minSpend.required)} is spent` : ""
            }`
          : ""}
      </div>
    </div>
  );
}

export function RewardCapCard({
  card,
  savingId,
  onTag,
}: {
  card: CardCapStatus;
  savingId: string | null;
  onTag: (expenseId: string, channel: PaymentChannel) => void;
}) {
  const { minSpend, untagged } = card;
  return (
    <div className="card reward-cap-card">
      <h3>{card.cardName}</h3>
      <p className="note">
        <b>
          {card.daysLeft} day{card.daysLeft === 1 ? "" : "s"} left
        </b>{" "}
        · {fmtCardDate(card.cycleStart)} – {fmtCardDate(card.cycleEnd)} ·{" "}
        {card.cycle === "statement" ? "statement month" : "calendar month"}
      </p>
      {minSpend ? (
        <div className="reward-cap-row">
          <div className="reward-cap-line">
            <span>Minimum spend</span>
            <span>
              <b>{fmt2(minSpend.spent)}</b> / {fmt2(minSpend.required)}
            </span>
          </div>
          <Bar label="Minimum spend" value={minSpend.spent} max={minSpend.required} tone="" />
          <div className="note">{minSpend.met ? "Met" : `${fmt2(minSpend.remaining)} to go`}</div>
        </div>
      ) : null}
      {card.buckets.map((b) => (
        <BucketRow key={b.id} bucket={b} minSpend={minSpend} />
      ))}
      {untagged.length > 0 ? (
        <details className="reward-cap-untagged">
          <summary>
            {untagged.length} transaction{untagged.length === 1 ? "" : "s"} (
            {fmt2(card.untaggedTotal)}) not counted in a cap: set payment type
          </summary>
          <ul>
            {untagged.map((t) => (
              <li key={t.id}>
                <span>
                  {fmtCardDate(t.spentAt)} · {t.note || t.category || "No note"} · {fmt2(t.amount)}
                </span>
                <PaymentChannelSelect
                  value={null}
                  disabled={savingId !== null}
                  onChange={(channel) => {
                    if (channel) onTag(t.id, channel);
                  }}
                />
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}

/** Spend against each card's bonus reward cap in its current cycle. */
export function CardRewardCaps() {
  const [cards, setCards] = useState<CardCapStatus[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const { res, data } = await fetchJson<{ cards?: CardCapStatus[]; error?: string }>(
        "/api/credit-cards/reward-caps",
        { credentials: "include" }
      );
      if (!res.ok) throw new Error(data.error ?? "Couldn't load your reward caps.");
      setCards(data.cards ?? []);
      setLoadError(null);
    } catch (e) {
      console.error("[CardRewardCaps] load failed", e);
      setLoadError(errorMessage(e, "Couldn't load your reward caps."));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useDomainEvent(["expense:changed", "cards:changed"], () => void load());

  const tag = async (expenseId: string, paymentChannel: PaymentChannel) => {
    setSavingId(expenseId);
    setSaveError(null);
    try {
      const { res, data } = await fetchJson<{ error?: string }>(`/api/expenses/${expenseId}`, {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ paymentChannel }),
      });
      if (!res.ok) throw new Error(data.error ?? "Couldn't save the payment type.");
      dispatchDomainEvent(["expense:changed"]);
    } catch (e) {
      console.error("[CardRewardCaps] tag failed", e);
      setSaveError(errorMessage(e, "Couldn't save the payment type."));
    } finally {
      setSavingId(null);
    }
  };

  return (
    <>
      <div className="section-head">
        <h2>Reward caps</h2>
      </div>
      {loadError ? (
        <LoadErrorCallout
          title="Couldn’t load your reward caps."
          message={loadError}
          onRetry={() => void load()}
        >
          Nothing has been changed.
        </LoadErrorCallout>
      ) : cards === null ? (
        <p className="note">Loading reward caps…</p>
      ) : cards.length === 0 ? (
        <p className="note">
          Caps are tracked for UOB Preferred Visa, DBS Woman&apos;s World and Singtel-UOB. To see
          one here, choose it from the catalog under Card configuration → Edit.
        </p>
      ) : (
        <>
          {saveError ? (
            <p className="note" role="alert" style={{ color: "var(--rust)" }}>
              {saveError}
            </p>
          ) : null}
          <div className="grid g3">
            {cards.map((c) => (
              <RewardCapCard
                key={c.creditCardId}
                card={c}
                savingId={savingId}
                onTag={(id, channel) => void tag(id, channel)}
              />
            ))}
          </div>
          <p className="note reward-cap-foot">
            Estimated from the spending you&apos;ve recorded. Banks exclude some merchants, so leave
            a small buffer near a cap. Use Other for spend that earns no bonus.
          </p>
        </>
      )}
    </>
  );
}
