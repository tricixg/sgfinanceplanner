"use client";

import { Tip } from "@/components/ui/Tip";
import { canReplaceLocalState } from "@/lib/me/local-data-actions";
import Link from "next/link";
import { useContext, useEffect, useState } from "react";
import type { DashboardState } from "@/lib/types";
import { AppDataContext } from "@/contexts/app-data-contexts";
import { fmt2 } from "@/lib/finance/helpers";
import { sgtTodayYmd } from "@/lib/time/sgt";
import { PartnerCard } from "@/components/PartnerCard";
import { ApplePayCard } from "@/components/integrations/ApplePayCard";
import { TelegramLinkCard } from "@/components/integrations/TelegramLinkCard";
import type { useHousehold } from "@/hooks/useHousehold";
import { DecimalInput } from "@/components/DecimalInput";
import { CustomiseAppCard } from "@/components/me/CustomiseAppCard";
import { IncomeSourcesCard } from "@/components/income/IncomeSourcesCard";

type Props = {
  state: DashboardState;
  setState: (s: DashboardState | ((p: DashboardState) => DashboardState)) => void;
  onSaveNow: () => void;
  saveMsg: string;
  userEmail?: string;
  hasPassword?: boolean;
  household?: ReturnType<typeof useHousehold>;
  onPartnerUnlinked?: () => void | Promise<void>;
  onSaveError?: (message: string) => void;
  /** Whether the signed-in income-category API is available (cloud mode). */
  authEnabled?: boolean;
};

export function TabMe({
  state: S,
  setState,
  onSaveNow,
  saveMsg,
  userEmail,
  hasPassword,
  household,
  onPartnerUnlinked,
  onSaveError,
  authEnabled = false,
}: Props) {
  const appData = useContext(AppDataContext);
  const [showPasswordForm, setShowPasswordForm] = useState(false);
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordMsg, setPasswordMsg] = useState("");
  const [savingPassword, setSavingPassword] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [editingSalary, setEditingSalary] = useState(false);
  const [savingSalary, setSavingSalary] = useState(false);
  const [salaryDraft, setSalaryDraft] = useState({
    monthlySal: S.monthlySal,
    salaryCreditDay: S.salaryCreditDay,
    dateOfBirth: S.dateOfBirth ?? "",
  });
  useEffect(() => {
    if (!editingSalary) {
      setSalaryDraft({
        monthlySal: S.monthlySal,
        salaryCreditDay: S.salaryCreditDay,
        dateOfBirth: S.dateOfBirth ?? "",
      });
    }
  }, [S.monthlySal, S.salaryCreditDay, S.dateOfBirth, editingSalary]);

  const startSalaryEdit = () => {
    setSalaryDraft({
      monthlySal: S.monthlySal,
      salaryCreditDay: S.salaryCreditDay,
      dateOfBirth: S.dateOfBirth ?? "",
    });
    setEditingSalary(true);
    console.info("[TabMe] salary edit on");
  };

  const cancelSalaryEdit = () => {
    setSalaryDraft({
      monthlySal: S.monthlySal,
      salaryCreditDay: S.salaryCreditDay,
      dateOfBirth: S.dateOfBirth ?? "",
    });
    setEditingSalary(false);
    console.info("[TabMe] salary edit cancelled");
  };

  const handleLogout = async () => {
    setSigningOut(true);
    try {
      const res = await fetch("/api/auth/signout", {
        method: "POST",
        credentials: "include",
      });
      if (!res.ok) {
        console.warn("[TabMe] sign out API failed", res.status);
      } else {
        console.info("[TabMe] signed out");
      }
    } catch (e) {
      console.warn("[TabMe] sign out API error", e);
    } finally {
      window.location.href = "/login";
    }
  };

  const saveSalary = async () => {
    setSavingSalary(true);
    try {
      if (appData?.configured) {
        await appData.saveProfile({
        monthlySal: salaryDraft.monthlySal,
        salaryCreditDay: salaryDraft.salaryCreditDay,
        dateOfBirth: salaryDraft.dateOfBirth,
        });
        console.info("[TabMe] salary saved to profile", salaryDraft);
      } else {
        setState((prev) => ({ ...prev, ...salaryDraft }));
        console.info("[TabMe] salary saved to local state", salaryDraft);
      }
      setEditingSalary(false);
      onSaveNow();
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Failed to save salary";
      console.error("[TabMe] salary save failed", e);
      onSaveError?.(msg);
    } finally {
      setSavingSalary(false);
    }
  };

  const passwordReady = newPassword.length >= 8 && newPassword === confirmPassword;
  // Only once the second entry has started, so the first isn't flagged mid-typing.
  const passwordHint = !confirmPassword
    ? ""
    : newPassword !== confirmPassword
      ? "Passwords do not match."
      : newPassword.length < 8
        ? "Password must be at least 8 characters."
        : "";

  const savePassword = async () => {
    if (!passwordReady) return;
    setSavingPassword(true);
    setPasswordMsg("");
    try {
      const res = await fetch("/api/auth/password", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: newPassword }),
      });
      const json = await res.json();
      if (!res.ok) {
        setPasswordMsg(json.error ?? "Failed to set password.");
        return;
      }
      setNewPassword("");
      setConfirmPassword("");
      setShowPasswordForm(false);
      setPasswordMsg(hasPassword ? "Password changed." : "Password created — you can now sign in with it.");
      console.info("[TabMe] password saved");
    } catch (e) {
      setPasswordMsg("Something went wrong.");
      console.error("[TabMe] password save failed", e);
    } finally {
      setSavingPassword(false);
    }
  };

  // Browser-only mode (signed out) keeps state in memory.
  const localMode = canReplaceLocalState(authEnabled);

  return (
    <section className="panel on">
      <Tip>
        Your salary lives here. When signed in, savings balances are on{" "}
        <b>Savings &amp; Goals</b>; legacy accounts below still apply if you use browser-only mode.
        Policies and premiums are on <Link href="/insurance">Insurance</Link>, CPF is on{" "}
        <b>CPF Outlook</b>, and ILP is on <b>Investment</b>. Click <b>Edit</b> on Salary to change
        take-home inputs.
      </Tip>

      <div className="section-head">
        <h2>Salary</h2>
        {editingSalary ? (
          <>
            <button
              type="button"
              className="btn ghost sm"
              disabled={savingSalary}
              onClick={cancelSalaryEdit}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn sm"
              disabled={savingSalary}
              onClick={() => void saveSalary()}
            >
              {savingSalary ? "Saving…" : "Save"}
            </button>
          </>
        ) : (
          <button type="button" className="btn ghost sm" onClick={startSalaryEdit}>
            Edit
          </button>
        )}
      </div>
      <div className="card">
        {editingSalary ? (
          <>
            <div className="table-scroll">
            <div className="editrow head">
              <span>Item</span>
              <span>Amount</span>
              <span></span>
              <span></span>
              <span></span>
            </div>
            <div className="editrow">
              <span>Monthly gross salary</span>
              <DecimalInput
                value={salaryDraft.monthlySal}
                onChange={(v) => setSalaryDraft((d) => ({ ...d, monthlySal: v }))}
              />
              <span></span>
              <span></span>
              <span></span>
            </div>
            <div className="editrow">
              <span>Salary credit day (1–31)</span>
              <DecimalInput
                value={salaryDraft.salaryCreditDay}
                onChange={(v) =>
                  setSalaryDraft((d) => ({
                    ...d,
                    salaryCreditDay: Math.min(31, Math.max(1, Math.round(v))),
                  }))
                }
              />
              <span className="note" style={{ gridColumn: "2 / -1" }}>
                Shorter months use the last day (e.g. 31 → 30 in Apr, 28/29 in Feb).
              </span>
              <span></span>
              <span></span>
            </div>
            <div className="editrow">
              <span>Date of birth</span>
              <input
                type="date"
                value={salaryDraft.dateOfBirth}
                max={sgtTodayYmd()}
                onChange={(e) =>
                  setSalaryDraft((d) => ({ ...d, dateOfBirth: e.target.value }))
                }
              />
              <span className="note" style={{ gridColumn: "2 / -1" }}>
                Sets your age-based CPF contribution and allocation rates.
              </span>
              <span></span>
              <span></span>
            </div>
            </div>
          </>
        ) : (
          <>
            <div className="minirow">
              <span className="k">Monthly gross salary</span>
              <span className="v">{fmt2(S.monthlySal)}</span>
            </div>
            <div className="minirow">
              <span className="k">Salary credit day</span>
              <span className="v">{S.salaryCreditDay || "—"}</span>
            </div>
            <div className="minirow">
              <span className="k">Date of birth</span>
              <span className="v">{S.dateOfBirth || "— (assumes CPF rates for under 35)"}</span>
            </div>
            <p className="note" style={{ marginTop: 8, marginBottom: 0 }}>
              Feeds cashflow and budget take-home · click Edit to change
            </p>
          </>
        )}
      </div>

      <IncomeSourcesCard authEnabled={authEnabled} />

      <CustomiseAppCard />

      <h2>Settings</h2>
      {household ? (
        <PartnerCard household={household} onPartnerUnlinked={onPartnerUnlinked} />
      ) : null}
      <TelegramLinkCard />
      <ApplePayCard />
      {userEmail ? (
        <div className="card settings-account">
          <h3 className="settings-account-title">Account</h3>
          <p className="note" style={{ marginTop: 0, marginBottom: 12 }}>
            Signed in as <strong>{userEmail}</strong>. Your dashboard syncs to the cloud
            while you are signed in.
          </p>

          <div style={{ marginBottom: 16 }}>
            <div className="section-head" style={{ marginBottom: 8 }}>
              <h4 style={{ margin: 0, fontSize: "0.9rem" }}>
                {hasPassword ? "Change password" : "Create password"}
              </h4>
              {!showPasswordForm ? (
                <button
                  type="button"
                  className="btn ghost sm"
                  onClick={() => {
                    setShowPasswordForm(true);
                    setPasswordMsg("");
                  }}
                >
                  {hasPassword ? "Change" : "Set up"}
                </button>
              ) : null}
            </div>
            {!showPasswordForm ? (
              <p className="note" style={{ marginTop: 0 }}>
                {hasPassword
                  ? "You can sign in with your password on the login page."
                  : "Set a password to sign in without a magic link."}
              </p>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 8, maxWidth: 320 }}>
                <input
                  type="password"
                  placeholder="New password (min 8 chars)"
                  value={newPassword}
                  autoComplete="new-password"
                  onChange={(e) => {
                    setNewPassword(e.target.value);
                    setPasswordMsg("");
                  }}
                />
                <input
                  type="password"
                  placeholder="Type the new password again"
                  value={confirmPassword}
                  autoComplete="new-password"
                  onChange={(e) => {
                    setConfirmPassword(e.target.value);
                    setPasswordMsg("");
                  }}
                />
                {passwordHint || passwordMsg ? (
                  <p className="note" role="alert" style={{ color: "var(--danger)", margin: 0 }}>
                    {passwordHint || passwordMsg}
                  </p>
                ) : null}
                <div style={{ display: "flex", gap: 8 }}>
                  <button
                    type="button"
                    className="btn sm"
                    disabled={savingPassword || !passwordReady}
                    onClick={() => void savePassword()}
                  >
                    {savingPassword ? "Saving…" : hasPassword ? "Change password" : "Create password"}
                  </button>
                  <button
                    type="button"
                    className="btn ghost sm"
                    disabled={savingPassword}
                    onClick={() => {
                      setShowPasswordForm(false);
                      setNewPassword("");
                      setConfirmPassword("");
                      setPasswordMsg("");
                    }}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
            {!showPasswordForm && passwordMsg ? (
              <p className="note" style={{ marginTop: 4, color: "var(--ok)" }}>
                {passwordMsg}
              </p>
            ) : null}
          </div>

          <button
            type="button"
            className="btn ghost"
            disabled={signingOut}
            onClick={handleLogout}
          >
            {signingOut ? "Signing out…" : "Log out"}
          </button>
        </div>
      ) : null}
      {localMode || saveMsg ? (
        <div className="card">
          <div className="toolbar">
            {localMode ? (
              <button type="button" className="btn ghost" onClick={onSaveNow}>
                Save now
              </button>
            ) : null}
            <span className="save-status">{saveMsg}</span>
          </div>
        </div>
      ) : null}
    </section>
  );
}
