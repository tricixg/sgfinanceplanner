/**
 * Error alerts (OPS-01): every `server_error` line can also be sent as a Telegram
 * message to the owner, through the app's existing bot. Off unless both
 * `TELEGRAM_BOT_TOKEN` and `ALERT_TELEGRAM_CHAT_ID` are set, so local runs and
 * tests send nothing.
 *
 * Privacy: the alert carries only fields of the already-scrubbed log line (scope,
 * message with emails/ids/tokens/amounts replaced, error code, method, path without
 * its query string, request ID). No request bodies, headers, cookies or user data.
 *
 * Volume: one alert per distinct scope + message every 10 minutes, and at most
 * 20 alerts an hour, per server instance. Delivery failures are written to the
 * log as a plain warning and never throw (and never raise another alert).
 */

import { after } from "next/server";

export type AlertResult = "sent" | "not_configured" | "throttled" | "failed";

/** The fields of a scrubbed server_error line that go into an alert. */
export type AlertFields = {
  scope: string;
  message: string;
  code?: string;
  method?: string;
  path?: string;
  requestId?: string;
  env?: string;
};

const REPEAT_WINDOW_MS = 10 * 60 * 1000;
const HOURLY_CAP = 20;
const SEND_TIMEOUT_MS = 3000;
const MAX_TEXT = 1000;

type AlertConfig = { token: string; chatId: string };

export function alertConfig(env: NodeJS.ProcessEnv = process.env): AlertConfig | null {
  const token = env.TELEGRAM_BOT_TOKEN?.trim();
  const chatId = env.ALERT_TELEGRAM_CHAT_ID?.trim();
  if (!token || !chatId) return null;
  return { token, chatId };
}

/** Plain-text alert body: one fact per line, nothing that is not in the log line. */
export function formatAlert(f: AlertFields): string {
  const lines = [`SG Finance server error${f.env ? ` (${f.env})` : ""}`, `Where: ${f.scope}`, `What: ${f.message}`];
  if (f.code) lines.push(`Code: ${f.code}`);
  if (f.method || f.path) lines.push(`Request: ${[f.method, f.path].filter(Boolean).join(" ")}`);
  if (f.requestId) lines.push(`Ref: ${f.requestId}`);
  return lines.join("\n").slice(0, MAX_TEXT);
}

// Per-instance throttle state. Kept on globalThis because Next bundles instrumentation
// and each route separately (see request-context.ts).
type ThrottleState = { lastByKey: Map<string, number>; sentAt: number[] };
const KEY = Symbol.for("sgfinanceplanner.alertThrottle");
type G = typeof globalThis & { [KEY]?: ThrottleState };

function throttleState(): ThrottleState {
  const g = globalThis as G;
  return (g[KEY] ??= { lastByKey: new Map(), sentAt: [] });
}

/** Test helper: forget what was sent. */
export function resetAlertThrottle(): void {
  const s = throttleState();
  s.lastByKey.clear();
  s.sentAt.length = 0;
}

/** True when this alert may go out now; records it if so. */
export function takeAlertSlot(key: string, now: number = Date.now()): boolean {
  const s = throttleState();
  const last = s.lastByKey.get(key);
  if (last !== undefined && now - last < REPEAT_WINDOW_MS) return false;
  while (s.sentAt.length > 0 && now - s.sentAt[0]! >= 60 * 60 * 1000) s.sentAt.shift();
  if (s.sentAt.length >= HOURLY_CAP) return false;
  s.lastByKey.set(key, now);
  s.sentAt.push(now);
  if (s.lastByKey.size > 500) {
    for (const [k, t] of s.lastByKey) if (now - t >= REPEAT_WINDOW_MS) s.lastByKey.delete(k);
  }
  return true;
}

/** Sends one Telegram message. Never throws. */
export async function sendAlertText(
  text: string,
  opts: { config?: AlertConfig | null; fetchImpl?: typeof fetch } = {}
): Promise<AlertResult> {
  const config = opts.config === undefined ? alertConfig() : opts.config;
  if (!config) return "not_configured";
  const doFetch = opts.fetchImpl ?? fetch;
  try {
    const res = await doFetch(`https://api.telegram.org/bot${config.token}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: config.chatId, text, disable_web_page_preview: true }),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
    if (!res.ok) {
      // Status only: the response body could echo the chat id.
      console.warn(`[observability/alerts] alert not delivered (HTTP ${res.status})`);
      return "failed";
    }
    return "sent";
  } catch (e) {
    const name = e instanceof Error ? e.name : "Error";
    console.warn(`[observability/alerts] alert not delivered (${name})`);
    return "failed";
  }
}

/**
 * Alert for one server_error line, throttled. Returns null when alerts are off,
 * so callers can skip scheduling anything.
 */
export function alertForServerError(
  fields: AlertFields,
  opts: { config?: AlertConfig | null; fetchImpl?: typeof fetch; now?: number } = {}
): Promise<AlertResult> | null {
  const config = opts.config === undefined ? alertConfig() : opts.config;
  if (!config) return null;
  if (!takeAlertSlot(`${fields.scope}|${fields.message}`, opts.now)) return Promise.resolve("throttled");
  return sendAlertText(formatAlert(fields), { config, fetchImpl: opts.fetchImpl });
}

/**
 * Runs `work` without delaying the response: inside a request, Next's `after()` keeps the
 * function alive until it finishes; outside one (`after` throws), it simply runs.
 */
export function runInBackground(work: () => Promise<unknown>): void {
  const safe = () => work().catch(() => undefined);
  try {
    after(safe);
  } catch {
    void safe();
  }
}
