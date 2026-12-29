"use client";

import { DomainPage } from "@/components/app/DomainPage";
import { TabInsurance } from "@/components/tabs/TabInsurance";

export function InsuranceRoute() {
  return (
    <DomainPage>
      {({ state, setState, loading }) =>
        loading ? (
          <p className="loading">Loading your financial data…</p>
        ) : (
          <TabInsurance state={state} setState={setState} />
        )
      }
    </DomainPage>
  );
}
