import { fmt, fmt2, formatMonthLabel } from "@/lib/finance/helpers";
import {
  BENEFIT_KINDS,
  FREQUENCIES,
  POLICY_TYPES,
  billedPremium,
  nextPremium,
  policyAlerts,
  type PolicyAlert,
} from "@/lib/insurance/policy";
import type { PremiumsPaid } from "@/lib/insurance/premiums-paid";
import type { InsurancePolicy, Loan } from "@/lib/types";

export function formatYmd(ymd: string): string {
  return new Date(`${ymd}T00:00:00Z`).toLocaleDateString("en-SG", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

function alertText(a: PolicyAlert, hasPlan: boolean): string {
  switch (a.kind) {
    case "expired":
      return `Cover ended on ${formatYmd(a.date!)}. Mark the policy as ended to stop counting its premium.`;
    case "plan-finished":
      return "The linked instalment plan has finished. Link the new plan, or choose No so Budget counts the premium.";
    case "plan-missing":
      return "Budget isn't counting this premium. Edit the policy to link its instalment plan, or save it to count the premium.";
    case "price-passed":
      return `The price was due to change${a.amount != null ? ` to ${fmt2(a.amount)}` : ""} on ${formatYmd(a.date!)}. Update the premium.`;
    case "renewal":
      return `${fmt2(a.amount!)} is due on ${formatYmd(a.date!)}.${
        hasPlan ? " If you split it into instalments again, link the new plan here." : ""
      }`;
  }
}

function paidNote({ recordedCount, assumedCount, paidBefore }: PremiumsPaid): string {
  const parts = [];
  if (paidBefore !== null) parts.push(`${fmt2(paidBefore)} before the app`);
  if (recordedCount) parts.push(`${recordedCount} recorded`);
  if (assumedCount) parts.push(`${assumedCount} counted as paid`);
  return parts.join(", ") || "None yet";
}

type Props = {
  policy: InsurancePolicy;
  loans: Loan[];
  today: string;
  /** Undefined until loaded, and for a policy that isn't saved yet. */
  paid?: PremiumsPaid;
  onEdit: () => void;
  editDisabled: boolean;
};

export function PolicyCard({ policy: p, loans, today, paid, onEdit, editDisabled }: Props) {
  const freq = FREQUENCIES[p.frequency ?? "monthly"];
  const loan = loans.find((l) => l.id === p.instalmentLoanId);
  const next = nextPremium(p, today);
  const alerts = policyAlerts(p, loans, today);
  const missing = paid?.missing ?? [];
  const needsCheck = alerts.length > 0 || missing.length > 0;
  const change = !p.ended && p.premiumChangeOn && p.premiumChangeOn > today ? p.premiumChangeOn : null;

  return (
    <article className="card insurance-policy">
      <div className="section-head">
        <div>
          <h3>{p.name || "Unnamed policy"}</h3>
          <p className="note">
            {[p.insurer, POLICY_TYPES[p.policyType ?? "other"], p.policyNo && `No. ${p.policyNo}`]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
        <span className={`status-pill ${p.ended ? "neutral" : needsCheck ? "watch" : "good"}`}>
          {p.ended ? "Ended" : needsCheck ? "Check" : "Active"}
        </span>
      </div>

      {alerts.map((a) => (
        <p className="insurance-alert" key={a.kind}>
          {alertText(a, Boolean(p.instalmentLoanId))}
        </p>
      ))}

      {missing.length ? (
        <p className="insurance-alert">
          No payment recorded for {missing.slice(0, 3).map(formatYmd).join(", ")}
          {missing.length > 3 ? ` and ${missing.length - 3} more` : ""}. If you paid, record it on Recurring.
        </p>
      ) : null}

      <div className="minirow">
        <span className="k">Premium</span>
        <span className="v">
          {fmt2(billedPremium(p))}/{freq.per}
        </span>
      </div>
      {loan && !p.ended ? (
        <div className="minirow">
          <span className="k">Paid by {loan.name}</span>
          <span className="v">
            {fmt2(loan.monthly)}/mo{loan.end ? ` until ${formatMonthLabel(loan.end)}` : ""}
          </span>
        </div>
      ) : null}
      {paid ? (
        <div className="minirow">
          <span className="k">
            Paid so far
            <span className="note insurance-benefit-label">{paidNote(paid)}</span>
          </span>
          <span className="v">{fmt2(paid.total)}</span>
        </div>
      ) : null}
      {next ? (
        <div className="minirow">
          <span className="k">Next premium</span>
          <span className="v">
            {formatYmd(next.date)} · {fmt2(next.amount)}
          </span>
        </div>
      ) : null}
      {change && p.premiumChangeAmount != null ? (
        <div className="minirow">
          <span className="k">From {formatYmd(change)}</span>
          <span className="v">
            {fmt2(p.premiumChangeAmount)}/{freq.per}
          </span>
        </div>
      ) : null}
      {p.startDate || p.endDate ? (
        <div className="minirow">
          <span className="k">Cover period</span>
          <span className="v">
            {p.startDate ? formatYmd(p.startDate) : "—"} to {p.endDate ? formatYmd(p.endDate) : "—"}
          </span>
        </div>
      ) : null}
      {(p.benefits ?? []).map((b, i) => (
        <div className="minirow" key={i}>
          <span className="k">
            {BENEFIT_KINDS[b.kind]}
            {b.label ? <span className="note insurance-benefit-label">{b.label}</span> : null}
          </span>
          <span className="v">{fmt(b.amount)}</span>
        </div>
      ))}
      {p.notes ? <p className="note">{p.notes}</p> : null}
      <button type="button" className="btn ghost sm" disabled={editDisabled} onClick={onEdit}>
        Edit<span className="sr-only"> {p.name}</span>
      </button>
    </article>
  );
}
