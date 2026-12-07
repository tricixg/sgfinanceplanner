"use client";

import Link from "next/link";
import { useContext, useEffect, useRef, useState } from "react";
import type { DashboardState } from "@/lib/types";
import { simulateCPF, simulateCPFFromContribution } from "@/lib/finance";
import { fmt2, formatMonthLabel } from "@/lib/finance/helpers";
import { ChartBox } from "@/components/ChartBox";
import { DecimalInput } from "@/components/DecimalInput";
import { AppDataContext } from "@/contexts/app-data-contexts";
import { sgtTodayYmd } from "@/lib/time/sgt";
import { CpfTransactionForm } from "@/components/cpf/CpfTransactionForm";
import { CpfOaHistory } from "@/components/cpf/CpfOaHistory";
import { CpfAssumptions } from "@/components/cpf/CpfAssumptions";
import { notifySaveFailed } from "@/lib/ui/notify";
import { CPF_EDIT_RETURN, readCpfEditParams, type CpfEditOrigin } from "@/lib/app/cpf-links";

type Props = {
  state: DashboardState;
  setState: (s: DashboardState | ((p: DashboardState) => DashboardState)) => void;
};

export function TabCPF({ state: S, setState }: Props) {
  const appData = useContext(AppDataContext);
  const [growth, setGrowth] = useState(3.5);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [cpfDraft, setCpfDraft] = useState({ oa: S.oa, sa: S.sa, ma: S.ma });
  // Another page (e.g. the FIRE Planner) can send the user here to edit balances, then back.
  const [returnTo, setReturnTo] = useState<CpfEditOrigin | null>(null);
  const [savedForReturn, setSavedForReturn] = useState(false);
  const balancesRef = useRef<HTMLDivElement>(null);

  const contributions = appData?.cpfContributions ?? [];
  const latestContribution = contributions[0];
  const series = latestContribution
    ? simulateCPFFromContribution(S, {
        oa: latestContribution.oa,
        sa: latestContribution.sa,
        ma: latestContribution.ma,
      })
    : simulateCPF(S, growth, sgtTodayYmd());
  const cpfNow = S.oa + S.sa + S.ma;

  const startEdit = () => {
    setCpfDraft({ oa: S.oa, sa: S.sa, ma: S.ma });
    setEditing(true);
    setSavedForReturn(false);
    console.info("[TabCPF] edit mode on");
  };

  // `/cpf?edit=balances&from=fire` opens the editor on arrival. Only on mount; `edit` is then
  // dropped from the URL so a refresh doesn't reopen it, while `from` keeps the way back.
  useEffect(() => {
    const { editBalances, from } = readCpfEditParams(window.location.search);
    setReturnTo(from);
    if (!editBalances) return;
    startEdit();
    const url = new URL(window.location.href);
    url.searchParams.delete("edit");
    window.history.replaceState(window.history.state, "", url.toString());
    balancesRef.current?.scrollIntoView?.({ block: "start", behavior: "smooth" });
    console.info("[TabCPF] opened balance editor from link", { from });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const saveCpf = async () => {
    setSaving(true);
    try {
      if (appData?.configured) {
        await appData.saveProfile(cpfDraft);
      } else {
        setState((prev) => ({ ...prev, ...cpfDraft }));
      }
      setEditing(false);
      setSavedForReturn(true);
      console.info("[TabCPF] CPF balances saved");
    } catch (e) {
      console.error("[TabCPF] CPF save failed", e);
      notifySaveFailed("your CPF balances", e);
    } finally {
      setSaving(false);
    }
  };

  const patchCpfDraft = (key: "oa" | "sa" | "ma", val: number) => {
    setCpfDraft((d) => ({ ...d, [key]: val }));
    console.info("[TabCPF] draft CPF balance edited", key);
  };

  const chartData = {
    labels: series.map((r) => r.label),
    datasets: [
      {
        label: "OA",
        data: series.map((r) => r.oa),
        borderColor: "#2f5d3a",
        backgroundColor: "rgba(47,93,58,.12)",
        fill: true,
        borderWidth: 2.5,
        tension: 0.3,
        pointRadius: 3,
      },
      {
        label: "SA",
        data: series.map((r) => r.sa),
        borderColor: "#3d6b8e",
        backgroundColor: "rgba(61,107,142,.10)",
        fill: true,
        borderWidth: 2.5,
        tension: 0.3,
        pointRadius: 3,
      },
      {
        label: "MA",
        data: series.map((r) => r.ma),
        borderColor: "#c08a2e",
        backgroundColor: "rgba(192,138,46,.10)",
        fill: true,
        borderWidth: 2.5,
        tension: 0.3,
        pointRadius: 3,
      },
    ],
  };

  return (
    <section className="panel on">
      {returnTo ? (
        <Link href={CPF_EDIT_RETURN[returnTo].href} className="link-more cpf-return">
          ‹ Back to {CPF_EDIT_RETURN[returnTo].label}
        </Link>
      ) : null}

      <div className="callout tip">
        <span className="ico">Tip</span>
        Update your current OA, SA, and MediSave balances below — they feed BTO planning, net
        worth (when CPF is included), and the 5-year projection. Log contributions, withdrawals and
        BTO payments below and your balances adjust automatically.
      </div>

      <CpfAssumptions state={S} />

      <div className="section-head" ref={balancesRef}>
        <h2>CPF balances · now</h2>
        {editing ? (
          <button
            type="button"
            className="btn sm"
            disabled={saving}
            onClick={() => void saveCpf()}
          >
            {saving ? "Saving…" : "Save"}
          </button>
        ) : (
          <button type="button" className="btn ghost sm" onClick={startEdit}>
            Edit
          </button>
        )}
      </div>

      {editing ? (
        <div className="card">
          <div className="table-scroll">
          <div className="editrow head">
            <span>Account</span>
            <span>Balance</span>
            <span></span>
            <span></span>
            <span></span>
          </div>
          {(
            [
              ["Ordinary Account (OA)", "oa"],
              ["Special Account (SA)", "sa"],
              ["MediSave (MA)", "ma"],
            ] as const
          ).map(([label, key]) => (
            <div className="editrow" key={key}>
              <span>{label}</span>
              <DecimalInput
                value={cpfDraft[key]}
                onChange={(v) => patchCpfDraft(key, v)}
              />
              <span></span>
              <span></span>
              <span></span>
            </div>
          ))}
          </div>
        </div>
      ) : (
        <div className="grid g4">
          <div className="stat">
            <div className="lbl">Ordinary Account · now</div>
            <div className="val">{fmt2(S.oa)}</div>
          </div>
          <div className="stat">
            <div className="lbl">Special Account · now</div>
            <div className="val">{fmt2(S.sa)}</div>
          </div>
          <div className="stat">
            <div className="lbl">MediSave · now</div>
            <div className="val">{fmt2(S.ma)}</div>
          </div>
          <div className="stat accent">
            <div className="lbl">Total CPF · now</div>
            <div className="val">{fmt2(cpfNow)}</div>
            <div className="note">Click Edit to update balances</div>
          </div>
        </div>
      )}

      {returnTo && savedForReturn && !editing ? (
        <div className="callout tip cpf-return-done" role="status">
          <span className="ico">Saved</span>
          Balances updated — the {CPF_EDIT_RETURN[returnTo].label} uses them straight away.{" "}
          <Link href={CPF_EDIT_RETURN[returnTo].href} className="link-more">
            Back to {CPF_EDIT_RETURN[returnTo].label} ›
          </Link>
        </div>
      ) : null}

      {appData?.configured ? (
        <>
          <CpfTransactionForm />
          <CpfOaHistory
            contributions={contributions}
            transactions={appData.cpfTransactions}
            currentOa={S.oa}
          />
        </>
      ) : null}

      <h2>CPF account growth · 5 years</h2>
      {latestContribution ? (
        <p className="ui-hint">
          Projected from your last logged contribution ({formatMonthLabel(latestContribution.month.slice(0, 7))}
          ): OA {fmt2(latestContribution.oa)} · SA {fmt2(latestContribution.sa)} · MediSave{" "}
          {fmt2(latestContribution.ma)} per month.
        </p>
      ) : (
        <div className="ctrl">
          <label>
            Salary growth / yr (projection)
            <DecimalInput value={growth} onChange={setGrowth} />
            %
          </label>
        </div>
      )}
      <div className="card">
        <ChartBox
          type="line"
          data={chartData}
          options={{
            responsive: true,
            maintainAspectRatio: false,
            plugins: { legend: { display: false } },
            scales: {
              x: { grid: { display: false } },
              y: {
                grid: { color: "#e6dfca" },
                ticks: {
                  callback: (v) => "$" + (Number(v) / 1000).toFixed(0) + "k",
                },
              },
            },
          }}
          tall
        />
      </div>

      <div className="card table-scroll">
        <table style={{ minWidth: "30rem" }}>
          <thead>
            <tr>
              <th>{latestContribution ? "Year" : "Year-end"}</th>
              <th className="num">OA</th>
              <th className="num">SA</th>
              <th className="num">MA</th>
              <th className="num">Total</th>
            </tr>
          </thead>
          <tbody>
            {series.map((r) => (
              <tr key={r.label}>
                <td>{r.label}</td>
                <td className="num">{fmt2(r.oa)}</td>
                <td className="num">{fmt2(r.sa)}</td>
                <td className="num">{fmt2(r.ma)}</td>
                <td className="num pos">
                  <b>{fmt2(r.oa + r.sa + r.ma)}</b>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
