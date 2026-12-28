import { ProgressBar } from "@/components/ui/ProgressBar";
import { expiryDateLabel, monthLabel, type MonthIndex } from "@/lib/miles/months";
import { CARD_POOLS, MILES_PROGRAMS, POOL_ORDER, programColor } from "@/lib/miles/programs";
import { nextExpiry, poolSummary, type PlanResult } from "@/lib/miles/plan";
import type { MilesLot } from "@/lib/miles/types";
import { fmt } from "@/components/miles/format";

type Props = { lots: MilesLot[]; plan: PlanResult; now: MonthIndex; krisflyer: number };

/** KrisFlyer, then one card per pool of points that convert together: balance, what to do next, and how far to the next 5,000 block. */
export function CardSummaries({ lots, plan, now, krisflyer }: Props) {
  const kfNext = nextExpiry(lots, "krisflyer", now);
  return (
    <div className="mt-cards">
      <div className="mt-pcard">
        <div className="mt-pcard-name">
          <i className="dot" style={{ background: programColor("krisflyer") }} />
          KrisFlyer
        </div>
        <div className="mt-pcard-big">
          {fmt(krisflyer)} <span className="note">miles</span>
        </div>
        <div className="mt-pcard-rule">{MILES_PROGRAMS.krisflyer.rule}</div>
        <div className="mt-pcard-act">
          {kfNext ? `First expiry ${expiryDateLabel(kfNext.month)} (${fmt(kfNext.amount)})` : "Nothing expiring"}
        </div>
      </div>
      {POOL_ORDER.map((pool) => {
        const rule = CARD_POOLS[pool];
        const s = poolSummary(pool, plan, lots, now);
        const action =
          s.action.kind === "convertBy" ? (
            <>
              Convert by <b>15 {monthLabel(s.action.month)}</b>
            </>
          ) : s.action.kind === "reachBlock" ? (
            `Convert once you reach ${fmt(rule.block)}`
          ) : s.action.kind === "whenBooking" ? (
            "Convert when you book"
          ) : (
            "Nothing due"
          );
        return (
          <div className="mt-pcard" key={pool}>
            <div className="mt-pcard-name">
              <i className="dot" style={{ background: programColor(pool) }} />
              {rule.name}
            </div>
            <div className="mt-pcard-big">
              {fmt(s.balance)} <span className="note">{rule.unit}</span>
            </div>
            <div className="mt-pcard-rule">
              = {fmt(s.convertibleMiles)} miles convertible now
              {s.cards.length === 1 ? ` · ${MILES_PROGRAMS[s.cards[0].program].rule}` : " · all your DBS cards together"}
            </div>
            {s.cards.length > 1 ? (
              <div className="mt-kpi-points">
                {s.cards.map((c) => (
                  <span key={c.program}>
                    <span>
                      <i className="dot" style={{ background: programColor(c.program) }} />
                      {MILES_PROGRAMS[c.program].short}
                      <span className="mt-pcard-rule"> · {MILES_PROGRAMS[c.program].rule}</span>
                    </span>
                    <b>{fmt(c.balance)}</b>
                  </span>
                ))}
              </div>
            ) : null}
            <div className="mt-pcard-act">{action}</div>
            <div className="mt-block">
              <div className="mt-block-top">
                <span>
                  <b>{fmt(s.short)}</b> short of the next block
                </span>
                <span className="note">
                  {fmt(s.remainder)} / {fmt(rule.block)}
                </span>
              </div>
              <ProgressBar value={s.remainder / rule.block} size="sm" label={`${fmt(s.remainder)} of ${fmt(rule.block)} towards the next block`} />
              <div className="mt-block-deadline">
                {s.deadline ? (
                  <>
                    Needed by <b>{expiryDateLabel(s.deadline.month)}</b>, or {fmt(s.deadline.atRisk)} {rule.unit} expire
                  </>
                ) : (
                  "No points at risk"
                )}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
