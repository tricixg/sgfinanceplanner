/**
 * Dead-man's switch for the month-end job (OPS-01).
 *
 * `MONTH_END_HEARTBEAT_URL` is a ping URL from a cron-monitoring service. The job
 * pings it on every authorised run (including the days it skips, so the monitor sees
 * Vercel Cron firing every scheduled day) and pings `<url>/fail` when the run fails.
 * If Vercel Cron stops firing or the secret is wrong, no ping arrives and the service
 * alerts. Off when the variable is unset. The URL is treated as a secret: never logged.
 */

export type HeartbeatResult = "sent" | "not_configured" | "failed";

const TIMEOUT_MS = 5000;

export function heartbeatUrl(env: NodeJS.ProcessEnv = process.env): URL | null {
  const raw = env.MONTH_END_HEARTBEAT_URL?.trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    return url.protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

/** `<url>/fail`, keeping any query string. */
export function failUrl(url: URL): URL {
  const out = new URL(url.toString());
  out.pathname = `${out.pathname.replace(/\/+$/, "")}/fail`;
  return out;
}

export async function pingHeartbeat(
  outcome: "ok" | "fail",
  opts: { url?: URL | null; fetchImpl?: typeof fetch } = {}
): Promise<HeartbeatResult> {
  const url = opts.url === undefined ? heartbeatUrl() : opts.url;
  if (!url) return "not_configured";
  const target = outcome === "fail" ? failUrl(url) : url;
  try {
    const res = await (opts.fetchImpl ?? fetch)(target, {
      method: "GET",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
    if (!res.ok) {
      console.warn(`[cron/month-end] heartbeat not delivered (HTTP ${res.status})`);
      return "failed";
    }
    return "sent";
  } catch (e) {
    console.warn(`[cron/month-end] heartbeat not delivered (${e instanceof Error ? e.name : "Error"})`);
    return "failed";
  }
}
