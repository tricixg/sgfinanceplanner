"use client";

import { useState } from "react";
import { ConfirmDeleteModal } from "@/components/ConfirmDeleteModal";
import { CommissionChart } from "@/components/content/CommissionChart";
import { CommissionPayForm } from "@/components/content/CommissionPayForm";
import { CommissionWeekModal } from "@/components/content/CommissionWeekModal";
import type { useContent } from "@/hooks/useContent";
import {
  addDays,
  commissionStatus,
  sumCommission,
  weekStartOf,
  type CommissionStatus,
} from "@/lib/content/commission";
import type { CommissionWeek } from "@/lib/content/types";
import { fmt2 } from "@/lib/finance/helpers";
import type { IncomeCategory } from "@/lib/income/types";
import { fmtOncallDay, fmtOncallRange, plural } from "@/lib/oncall/format";
import type { UserSavingsAccount } from "@/lib/savings/types";

type Props = {
  content: ReturnType<typeof useContent>;
  accounts: UserSavingsAccount[];
  categories: IncomeCategory[];
  today: string;
};

const STATUS: Record<CommissionStatus, { label: string; tone: string }> = {
  pending: { label: "Not paid yet", tone: "watch" },
  paid: { label: "Paid", tone: "good" },
  unlinked: { label: "Paid, no deposit linked", tone: "neutral" },
};

const weekLabel = (w: CommissionWeek) => fmtOncallRange(w.weekStart, addDays(w.weekStart, 6));

export function ShopeeCommission({ content, accounts, categories, today }: Props) {
  // undefined = closed; null = new week.
  const [editing, setEditing] = useState<CommissionWeek | null | undefined>(undefined);
  const [paying, setPaying] = useState<CommissionWeek | null>(null);
  const [deleting, setDeleting] = useState<CommissionWeek | null>(null);
  const [undoing, setUndoing] = useState<CommissionWeek | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; err?: boolean }>({ text: "" });

  const weeks = [...content.commissions].sort((a, b) => b.weekStart.localeCompare(a.weekStart));
  const year = today.slice(0, 4);
  // By payment date once paid, like the rest of the app's income.
  const thisYear = weeks.filter((w) => w.receivedOn?.startsWith(year));
  const pending = weeks.filter((w) => commissionStatus(w) === "pending");
  const best = weeks.reduce<CommissionWeek | null>(
    (b, w) => (!b || w.amount > b.amount ? w : b),
    null
  );
  const undoShared = undoing?.savingsTransactionId
    ? weeks.filter((w) => w.savingsTransactionId === undoing.savingsTransactionId).length
    : 1;

  const run = async (action: () => Promise<void>, done: string, failed: string) => {
    setBusy(true);
    try {
      await action();
      setMsg({ text: done });
    } catch (e) {
      setMsg({ text: e instanceof Error ? e.message : failed, err: true });
    } finally {
      setBusy(false);
      setDeleting(null);
      setUndoing(null);
      setEditing(undefined);
    }
  };

  return (
    <>
      {paying ? (
        <CommissionPayForm
          key={paying.id}
          weeks={weeks}
          accounts={accounts}
          categories={categories}
          initialWeek={paying}
          today={today}
          onSave={async (input) => {
            await content.payWeeks(input);
            setPaying(null);
            setMsg({ text: `Added a ${fmt2(input.amount)} deposit.` });
          }}
          onCancel={() => setPaying(null)}
        />
      ) : null}

      <div className="grid g3">
        <div className="stat accent">
          <div className="lbl">Commission received in {year}</div>
          <div className="val">{fmt2(sumCommission(thisYear))}</div>
          <div className="note">{plural(thisYear.length, "week")}</div>
        </div>
        <div className="stat">
          <div className="lbl">Not paid yet</div>
          <div className="val">{fmt2(sumCommission(pending))}</div>
          <div className="note">{plural(pending.length, "week")}</div>
        </div>
        <div className="stat">
          <div className="lbl">Best week</div>
          <div className="val">{best ? fmt2(best.amount) : "–"}</div>
          <div className="note">{best ? weekLabel(best) : "No weeks logged"}</div>
        </div>
      </div>

      <CommissionChart weeks={weeks} today={today} />

      <section className="oncall-section">
        <div className="oncall-sec-head">
          <h2>Weeks</h2>
          <button type="button" className="btn sm" onClick={() => setEditing(null)}>
            Log a week
          </button>
        </div>
        {msg.text ? (
          <p className={`oncall-msg${msg.err ? " err" : ""}`} role="status">
            {msg.text}
          </p>
        ) : null}
        <div className="table-scroll oncall-table-wrap">
          <table className="oncall-table content-table commission-table">
            <thead>
              <tr>
                <th className="left">Week</th>
                <th className="num">Commission</th>
                <th className="left">Status</th>
                <th className="left">Paid on</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {weeks.length === 0 ? (
                <tr>
                  <td colSpan={5} className="oncall-empty">
                    No weeks logged yet. Press Log a week when Shopee shows a new bill.
                  </td>
                </tr>
              ) : null}
              {weeks.map((w) => {
                const status = commissionStatus(w);
                return (
                  <tr key={w.id}>
                    <td className="left">
                      <button type="button" className="content-name" onClick={() => setEditing(w)}>
                        {weekLabel(w)}
                      </button>
                      {w.note ? <span className="oncall-note-line">{w.note}</span> : null}
                    </td>
                    <td className="num">
                      <b>{fmt2(w.amount)}</b>
                    </td>
                    <td className="left oncall-nowrap">
                      <span className={`status-pill ${STATUS[status].tone}`}>{STATUS[status].label}</span>
                    </td>
                    <td className="left oncall-nowrap">{w.receivedOn ? fmtOncallDay(w.receivedOn) : "–"}</td>
                    <td>
                      <div className="oncall-actions">
                        {status === "paid" ? (
                          <button type="button" className="btn ghost sm" onClick={() => setUndoing(w)}>
                            Undo payment
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="btn ghost sm"
                            onClick={() => {
                              setPaying(w);
                              setMsg({ text: "" });
                              window.scrollTo({ top: 0, behavior: "smooth" });
                            }}
                          >
                            {status === "pending" ? "Record payment" : "Add deposit"}
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {editing !== undefined && !deleting ? (
        <CommissionWeekModal
          key={editing?.id ?? "new"}
          week={editing}
          defaultDay={addDays(weekStartOf(today), -7)}
          today={today}
          accounts={accounts}
          categories={categories}
          onSave={async (input) => {
            if (editing) await content.updateWeek(editing.id, input);
            else await content.logWeek(input);
            setMsg({
              text: editing
                ? "Saved."
                : input.deposit
                  ? `Week logged. Added a ${fmt2(input.amount ?? 0)} deposit.`
                  : "Week logged.",
            });
            setEditing(undefined);
          }}
          onDelete={() => setDeleting(editing)}
          onClose={() => setEditing(undefined)}
        />
      ) : null}
      {deleting ? (
        <ConfirmDeleteModal
          title="Delete week?"
          message={`Delete the commission for ${weekLabel(deleting)}? This can't be undone.`}
          busy={busy}
          onCancel={() => setDeleting(null)}
          onConfirm={() =>
            void run(() => content.deleteWeek(deleting.id), "Week deleted.", "Failed to delete the week")
          }
        />
      ) : null}
      {undoing ? (
        <ConfirmDeleteModal
          title="Undo payment?"
          confirmLabel="Undo payment"
          message={`${undoShared > 1 ? `The ${undoShared} weeks this deposit covers go` : "This week goes"} back to not paid. ${
            undoing.createdDeposit
              ? "The deposit is removed from your account and income."
              : "The deposit stays in your account and income, so recording the payment again would add a second one."
          }`}
          busy={busy}
          onCancel={() => setUndoing(null)}
          onConfirm={() =>
            void run(
              () => content.undoWeekPayment(undoing.id),
              "Payment undone.",
              "Failed to undo the payment"
            )
          }
        />
      ) : null}
    </>
  );
}
