"use client";

import Link from "next/link";
import { useContext, useState } from "react";
import { AppDataContext } from "@/contexts/app-data-contexts";
import { PolicyCard, formatYmd } from "@/components/insurance/PolicyCard";
import { PolicyForm } from "@/components/insurance/PolicyForm";
import { EmptyState } from "@/components/ui/States";
import { useDomainLoadError } from "@/hooks/useDomainLoadError";
import { usePremiumsPaid } from "@/hooks/usePremiumsPaid";
import { computedInsuranceMonthly, defaultInsurancePolicy } from "@/lib/finance/insurance";
import { fmt, fmt2 } from "@/lib/finance/helpers";
import {
  BENEFIT_KINDS,
  coverTotals,
  nextPremium,
  withBudgetPremium,
  yearlyPremium,
} from "@/lib/insurance/policy";
import { sgtTodayYmd } from "@/lib/time/sgt";
import type { DashboardState, InsurancePolicy } from "@/lib/types";

type Props = {
  state: DashboardState;
  setState: (s: DashboardState | ((p: DashboardState) => DashboardState)) => void;
};

/** Index of the policy being edited; "new" while adding one. */
type Editing = number | "new" | null;

const COVER_TILES = ["death", "disability", "critical", "accident"] as const;

export function TabInsurance({ state: S, setState }: Props) {
  const appData = useContext(AppDataContext);
  const loadError = Boolean(useDomainLoadError("profile").error);
  const { paid, error: paidError } = usePremiumsPaid();
  const [editing, setEditing] = useState<Editing>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const today = sgtTodayYmd();
  const policies = S.insurancePolicies;
  const cover = coverTotals(policies, today);
  const next = policies
    .map((p) => ({ name: p.name, due: nextPremium(p, today) }))
    .filter((x) => x.due)
    .sort((a, b) => a.due!.date.localeCompare(b.due!.date))[0];
  const paidTotal = paid ? policies.reduce((s, p) => s + (paid[p.id ?? ""]?.total ?? 0), 0) : null;
  const ilpMonthly = S.ilpPolicies.reduce((s, p) => s + p.monthlyPremium, 0);

  const save = async (list: InsurancePolicy[], deletedId?: string) => {
    setSaving(true);
    setError("");
    try {
      if (appData?.configured) {
        await appData.saveProfilePolicies({
          insurancePolicies: list,
          deletedInsuranceIds: deletedId ? [deletedId] : [],
        });
      } else {
        setState((prev) => ({ ...prev, insurancePolicies: list }));
      }
      setEditing(null);
      console.info("[TabInsurance] saved", { count: list.length });
    } catch (e) {
      console.error("[TabInsurance] save failed", e);
      setError(e instanceof Error ? e.message : "Failed to save insurance");
    } finally {
      setSaving(false);
    }
  };

  const open = (which: Editing) => {
    setError("");
    setEditing(which);
  };

  const form = (policy: InsurancePolicy, index: number | null) => (
    <div key={policy.id ?? index ?? "new"}>
      <PolicyForm
        policy={policy}
        loans={S.loans}
        saving={saving}
        onCancel={() => open(null)}
        onSave={(draft) => {
          const p = withBudgetPremium(draft);
          void save(
            index === null ? [...policies, p] : policies.map((x, i) => (i === index ? p : x))
          );
        }}
        onDelete={
          index === null
            ? undefined
            : () => {
                if (
                  window.confirm(
                    `Delete ${policy.name || "this policy"}? Recorded payments stay but lose their link to it. To keep the link, mark it as ended instead.`
                  )
                ) {
                  void save(policies.filter((_, i) => i !== index), policy.id);
                }
              }
        }
      />
      {error ? (
        <div className="callout urgent" role="alert">
          <span className="ico">Warning</span>
          {error}
        </div>
      ) : null}
    </div>
  );

  return (
    <section className="panel on insurance-page">
      <div className="grid g4">
        <div className="stat accent">
          <div className="lbl">In Budget / month</div>
          <div className="val">{fmt2(computedInsuranceMonthly(S))}</div>
          <div className="note">Leaves out premiums paid by an instalment plan</div>
        </div>
        <div className="stat">
          <div className="lbl">Premiums / year</div>
          <div className="val">{fmt2(policies.reduce((s, p) => s + yearlyPremium(p), 0))}</div>
          <div className="note">All active policies, however they are paid</div>
        </div>
        <div className="stat">
          <div className="lbl">Paid so far</div>
          <div className="val">{paidTotal === null ? "—" : fmt2(paidTotal)}</div>
          <div className="note">
            {paidError ? "Couldn't load payments. Refresh to try again." : "Since each policy started, without ILPs"}
          </div>
        </div>
        <div className="stat">
          <div className="lbl">Next premium</div>
          <div className="val">{next ? formatYmd(next.due!.date) : "—"}</div>
          <div className="note">
            {next ? `${next.name} · ${fmt2(next.due!.amount)}` : "Add a due day or start date"}
          </div>
        </div>
      </div>

      <h2>Your cover</h2>
      <div className="grid g4">
        {COVER_TILES.map((kind) => (
          <div className="stat" key={kind}>
            <div className="lbl">{BENEFIT_KINDS[kind]}</div>
            <div className="val">{cover[kind] > 0 ? fmt(cover[kind]) : "—"}</div>
          </div>
        ))}
      </div>
      <p className="note">
        Don&apos;t add these together: one policy can pay several kinds from the same sum. ILP cover
        isn&apos;t included.
      </p>

      <div className="section-head">
        <h2>Policies</h2>
        <button
          type="button"
          className="btn ghost sm"
          disabled={loadError || editing !== null}
          onClick={() => open("new")}
        >
          + Add policy
        </button>
      </div>
      {editing === "new" ? form(defaultInsurancePolicy(), null) : null}
      {policies.length === 0 && editing === null ? (
        <div className="card">
          <EmptyState
            emoji="☂️"
            title="No policies yet"
            action={
              <button type="button" className="btn sm" disabled={loadError} onClick={() => open("new")}>
                Add a policy
              </button>
            }
          >
            Add term life, accident, critical illness or other cover to count the premiums in your budget.
          </EmptyState>
        </div>
      ) : null}
      <div className="insurance-policies">
        {policies.map((p, i) =>
          editing === i ? (
            <div className="insurance-editing" key={p.id ?? i}>
              {form(p, i)}
            </div>
          ) : (
            <PolicyCard
              key={p.id ?? i}
              policy={p}
              loans={S.loans}
              today={today}
              paid={paid?.[p.id ?? ""]}
              editDisabled={loadError || editing !== null}
              onEdit={() => open(i)}
            />
          )
        )}
      </div>

      {S.ilpPolicies.length > 0 ? (
        <div className="card">
          <div className="minirow">
            <span className="k">Investment-linked policies (ILP)</span>
            <span className="v">{fmt2(ilpMonthly)}/mo</span>
          </div>
          <p className="note">
            Counted separately in Budget. Manage them on <Link href="/wealth">Investment</Link>.
          </p>
        </div>
      ) : null}
    </section>
  );
}
