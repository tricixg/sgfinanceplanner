"use client";

import { EmptyState } from "@/components/ui/States";
import { useState } from "react";
import { ConfirmDeleteModal } from "@/components/ConfirmDeleteModal";
import type { MilesAction } from "@/lib/miles/ledger";
import { expiryDateLabel, monthLabel } from "@/lib/miles/months";
import { sourceInfo } from "@/lib/miles/programs";
import type { MilesActivity } from "@/lib/miles/types";
import { errorMessage } from "@/lib/ui/notify";
import { fmt, fmtFee } from "@/components/miles/format";

type Props = {
  activity: MilesActivity[];
  mutate: (action: MilesAction) => Promise<void>;
  disabled?: boolean;
};

/** Conversions and redemptions, newest first, each with Undo. */
export function MilesActivityList({ activity, mutate, disabled }: Props) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [confirm, setConfirm] = useState<MilesActivity | null>(null);

  if (!activity.length) {
    return (
      <EmptyState
        emoji="🌏"
        title="No conversions or redemptions yet"
      >
        Use the Conversion or Redemption tab above to log one.
      </EmptyState>
    );
  }

  const undo = async (id: string) => {
    setBusyId(id);
    setErrors({});
    try {
      await mutate({ action: "undo", activityId: id });
    } catch (e) {
      console.error("[MilesActivityList] undo failed", e);
      setErrors({ [id]: errorMessage(e, "Couldn't undo that. Please try again.") });
    } finally {
      setBusyId(null);
      setConfirm(null);
    }
  };

  const confirmMessage = (a: MilesActivity): string => {
    const rule = sourceInfo(a.program);
    return a.kind === "convert"
      ? `${fmt(a.amount)} ${rule.unit} go back to ${a.program === "dbs" ? "the cards they came from" : rule.name}, and the ${fmt(a.miles)} KrisFlyer miles from this conversion are removed${a.feeExpenseId ? `, along with the ${fmtFee(a.fee)} fee expense` : ""}. Only do this if the conversion didn't go through.`
      : `${fmt(a.miles)} KrisFlyer miles${a.description ? ` used for ${a.description}` : ""} go back to the lots they came from.`;
  };

  const sorted = [...activity].sort((a, b) => b.month - a.month || b.createdAt.localeCompare(a.createdAt));
  const fees = activity.filter((a) => a.kind === "convert").reduce((s, a) => s + a.fee, 0);

  return (
    <>
      <ul className="mt-acts">
        {sorted.map((a) => {
          const rule = sourceInfo(a.program);
          return (
            <li key={a.id}>
              <span className="mt-acts-when">{monthLabel(a.month)}</span>
              <span className="mt-acts-what">
                {a.kind === "convert" ? (
                  <>
                    <b>
                      Converted {fmt(a.amount)} {rule.unit}
                    </b>{" "}
                    {a.program === "dbs" ? "" : `from ${rule.name} `}into {fmt(a.miles)} KrisFlyer miles
                    <span className="mt-sub">
                      Fee {fmtFee(a.fee)}
                      {a.feeExpenseId ? " (logged as an expense)" : ""} · miles valid until {expiryDateLabel(a.month + 36)}
                    </span>
                  </>
                ) : (
                  <>
                    <b>Redeemed {fmt(a.miles)} KrisFlyer miles</b>
                    {a.description ? ` for ${a.description}` : ""}
                    <span className="mt-sub">Taken from your oldest miles first</span>
                  </>
                )}
                {errors[a.id] ? (
                  <span className="mt-form-error" role="alert">
                    {errors[a.id]}
                  </span>
                ) : null}
              </span>
              <button type="button" className="btn ghost sm" disabled={disabled || busyId !== null} onClick={() => setConfirm(a)}>
                {busyId === a.id ? "Undoing…" : "Undo"}
              </button>
            </li>
          );
        })}
        {fees ? (
          <li className="mt-acts-foot">
            <span />
            <span className="note">Conversion fees so far: {fmtFee(fees)}</span>
            <span />
          </li>
        ) : null}
      </ul>
      {confirm ? (
        <ConfirmDeleteModal
          title={confirm.kind === "convert" ? "Undo this conversion?" : "Undo this redemption?"}
          message={confirmMessage(confirm)}
          confirmLabel={confirm.kind === "convert" ? "Undo conversion" : "Undo redemption"}
          danger={false}
          busy={busyId !== null}
          onConfirm={() => void undo(confirm.id)}
          onCancel={() => setConfirm(null)}
        />
      ) : null}
    </>
  );
}
