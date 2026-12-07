"use client";

import Link from "next/link";
import { Icon } from "@/components/ui/Icon";
import { normalizeFirePlan, type BudgetTier } from "@/lib/fire/plan";

const TIER_LABEL: Record<BudgetTier, string> = {
  basic: "Lean (basic budget)",
  comfortable: "Regular (comfortable budget)",
  premium: "Fat (premium budget)",
};

/**
 * One line about the user's saved FIRE plan, read from the stored inputs only — the projection
 * itself needs the full planner data, so the Dashboard doesn't run it.
 */
export function firePlanSummary(stored: unknown): string {
  if (stored == null || typeof stored !== "object") {
    return "See when you could retire early, and how to bridge the years until CPF LIFE starts.";
  }
  const plan = normalizeFirePlan(stored);
  return `Your plan: retire at ${plan.retirementAge}, ${TIER_LABEL[plan.targetTier]} FIRE, CPF LIFE from ${plan.cpf.lifeStartAge}.`;
}

/** Entry point to the FIRE Planner from the Dashboard. */
export function FirePlannerCard({ stored }: { stored: unknown }) {
  return (
    <Link href="/fire" className="card dash-fire-link">
      <span className="dash-fire-icon" aria-hidden="true">
        <Icon name="flame" />
      </span>
      <span className="dash-fire-text">
        <span className="dash-fire-title">FIRE Planner</span>
        <span className="dash-fire-sub">{firePlanSummary(stored)}</span>
      </span>
      <span className="link-more dash-fire-go">
        Open
        <Icon name="chevron-right" />
      </span>
    </Link>
  );
}
