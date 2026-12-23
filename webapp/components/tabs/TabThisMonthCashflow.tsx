"use client";

import { CashPlanCard } from "@/components/cashflow/CashPlanCard";
import { useCardStatements } from "@/hooks/useCardStatements";
import type { DashboardState } from "@/lib/types";

type Props = {
  state: DashboardState;
  authEnabled?: boolean;
};

export function TabThisMonthCashflow({ state, authEnabled = false }: Props) {
  const cardStatements = useCardStatements(authEnabled);
  return (
    <section className="panel on">
      <CashPlanCard state={state} authEnabled={authEnabled} cardStatements={cardStatements} />
    </section>
  );
}
