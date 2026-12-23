"use client";

import { useCallback, useEffect, useState } from "react";
import { ErrorState } from "@/components/ui/States";
import { fetchJson } from "@/lib/fetch-json";
import { errorMessage } from "@/lib/ui/notify";

type Status = {
  connected?: boolean;
  createdAt?: string | null;
  lastUsedAt?: string | null;
  url?: string;
  shortcutUrl?: string | null;
  error?: string;
};

const ENDPOINT = "/api/integrations/apple-pay/key";
const day = (iso: string) => new Date(iso).toLocaleDateString("en-SG");

export function ApplePayCard() {
  const [status, setStatus] = useState<Status | null>(null);
  const [newKey, setNewKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [loadError, setLoadError] = useState("");

  const loadStatus = useCallback(async () => {
    setLoadError("");
    try {
      const { res, data } = await fetchJson<Status>(ENDPOINT, { credentials: "include" });
      if (!res.ok) throw new Error(data.error ?? "Couldn't load your Apple Pay status.");
      setStatus(data);
    } catch (e) {
      console.error("[ApplePayCard] status load failed", e);
      setLoadError(errorMessage(e, "Couldn't load your Apple Pay status."));
    }
  }, []);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const send = async (method: "POST" | "DELETE", failed: string) => {
    setBusy(true);
    setMsg("");
    try {
      const { res, data } = await fetchJson<{ key?: string; error?: string }>(ENDPOINT, {
        method,
        credentials: "include",
      });
      if (!res.ok) throw new Error(data.error ?? failed);
      setNewKey(data.key ?? "");
      if (method === "DELETE") setMsg("Apple Pay disconnected.");
      await loadStatus();
    } catch (e) {
      console.error("[ApplePayCard] request failed", method, e);
      setMsg(errorMessage(e, failed));
    } finally {
      setBusy(false);
    }
  };

  const createKey = () => {
    if (status?.connected && !window.confirm("Replace your key? Your shortcut stops working until you paste in the new one.")) return;
    void send("POST", "Couldn't create a key");
  };

  const disconnect = () => {
    if (!window.confirm("Disconnect Apple Pay? New taps won't be logged.")) return;
    void send("DELETE", "Couldn't disconnect Apple Pay");
  };

  return (
    <div className="card">
      <h3>Apple Pay</h3>
      {loadError && !status ? (
        <ErrorState message={loadError} onRetry={() => void loadStatus()} />
      ) : !status ? (
        <p className="note">Loading…</p>
      ) : (
        <>
          <p className="note" style={{ marginTop: 0 }}>
            Log in-store iPhone taps as expenses, using a Shortcuts automation.
          </p>
          {status.connected ? (
            <p className="note">
              Connected{status.createdAt ? ` since ${day(status.createdAt)}` : ""} ·{" "}
              {status.lastUsedAt ? `last request ${day(status.lastUsedAt)}` : "no requests yet"}
            </p>
          ) : null}
          {newKey ? (
            <>
              <p>
                <strong>Your key:</strong>{" "}
                <code style={{ overflowWrap: "anywhere" }}>{newKey}</code>
              </p>
              <p className="note">Copy it now. It won&apos;t be shown again.</p>
              <ol className="note">
                {status.shortcutUrl ? (
                  <li>
                    <a href={status.shortcutUrl} target="_blank" rel="noopener noreferrer">
                      Add the shortcut
                    </a>{" "}
                    and paste your key when it asks.
                  </li>
                ) : (
                  <li>
                    In your shortcut&apos;s Get Contents of URL action, set the URL to{" "}
                    <code style={{ overflowWrap: "anywhere" }}>{status.url}</code> and the{" "}
                    <code>x-ingest-key</code> header to your key.
                  </li>
                )}
                <li>
                  In Shortcuts → Automation, add a Wallet (Transaction) automation that runs
                  immediately and starts the shortcut.
                </li>
              </ol>
            </>
          ) : null}
          <div className="toolbar">
            <button
              type="button"
              className={status.connected ? "btn ghost sm" : "btn sm"}
              disabled={busy}
              onClick={createKey}
            >
              {status.connected ? "Replace key" : "Connect Apple Pay"}
            </button>
            {status.connected ? (
              <button type="button" className="btn ghost sm" disabled={busy} onClick={disconnect}>
                Disconnect
              </button>
            ) : null}
          </div>
        </>
      )}
      {msg ? <p className="note">{msg}</p> : null}
    </div>
  );
}
