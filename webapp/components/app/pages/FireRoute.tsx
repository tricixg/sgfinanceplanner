"use client";

import { DomainPage } from "@/components/app/DomainPage";
import { FirePage } from "@/components/fire/FirePage";

export function FireRoute() {
  return (
    <DomainPage>
      {({ state, loading }) =>
        loading ? <p className="loading">Loading your financial data…</p> : <FirePage state={state} />
      }
    </DomainPage>
  );
}
