const SGT_TIMEZONE = "Asia/Singapore";

export function sgtParts(now: Date = new Date()): {
  year: string;
  month: string;
  day: string;
  hour: string;
  minute: string;
  second: string;
} {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: SGT_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);

  const get = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((p) => p.type === type)?.value ?? "";

  return {
    year: get("year"),
    month: get("month"),
    day: get("day"),
    hour: get("hour"),
    minute: get("minute"),
    second: get("second"),
  };
}

/** HH:mm:ss wall clock in Singapore. */
export function sgtNowTimeHms(now?: Date): string {
  const p = sgtParts(now);
  return `${p.hour}:${p.minute}:${p.second}`;
}

export function normalizeSpentTimeHms(spentTime: string): string {
  const t = spentTime.trim();
  if (/^\d{2}:\d{2}$/.test(t)) return `${t}:00`;
  if (/^\d{2}:\d{2}:\d{2}$/.test(t)) return t;
  return "00:00:00";
}

/** Combine spent date/time (entered as SGT) into an ISO instant. */
export function sgtSpentAtToIso(spentAt: string, spentTime: string): string {
  const date = spentAt.slice(0, 10);
  return `${date}T${normalizeSpentTimeHms(spentTime)}+08:00`;
}

/**
 * Normalize any parseable ISO instant (UTC `Z`, offset, or SGT +08:00) to a single
 * SGT wall-clock sort key used across transaction history.
 */
export function isoInstantToSgtSortAt(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) {
    console.warn("[sgt] invalid iso for sortAt", { iso });
    return iso;
  }
  const p = sgtParts(d);
  const hour = String(Number(p.hour) % 24).padStart(2, "0");
  return `${p.year}-${p.month}-${p.day}T${hour}:${p.minute}:${p.second}+08:00`;
}

/** Newest-first compare for unified transaction history (parses real instants). */
export function compareSgtSortAtDescending(a: string, b: string): number {
  const ta = new Date(a).getTime();
  const tb = new Date(b).getTime();
  if (Number.isNaN(ta) || Number.isNaN(tb)) {
    return a < b ? 1 : a > b ? -1 : 0;
  }
  return tb - ta;
}

/** YYYY-MM-DD in Singapore time (UTC+8). */
export function sgtTodayYmd(now?: Date): string {
  const p = sgtParts(now);
  return `${p.year}-${p.month}-${p.day}`;
}

/** YYYY-MM-DDTHH:mm for datetime-local inputs in Singapore time. */
export function sgtNowInputDateTime(now?: Date): string {
  const p = sgtParts(now);
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

/** YYYY-MM-DD in Singapore time for N days ago (0 = today). */
export function sgtYmdDaysAgo(daysAgo: number, now: Date = new Date()): string {
  const ms = Math.max(0, Math.floor(daysAgo)) * 86400000;
  return sgtTodayYmd(new Date(now.getTime() - ms));
}


const SGT_OFFSET = "+08:00";
const YMD = /^\d{4}-\d{2}-\d{2}$/;
const BARE_DATE = /^\d{4}-\d{2}(-\d{2})?$/;
const HAS_ZONE = /(Z|[+-]\d{2}:?\d{2})$/i;

function nextYmd(ymd: string): string {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
}

/**
 * Inclusive lower bound for a `timestamptz` filter: the start of Singapore
 * calendar day `ymd` (00:00 SGT, which is 16:00 UTC the day before).
 */
export function sgtDayStartIso(ymd: string): string {
  if (!YMD.test(ymd)) throw new RangeError(`sgtDayStartIso: expected YYYY-MM-DD, got ${ymd}`);
  return `${ymd}T00:00:00${SGT_OFFSET}`;
}

/**
 * Exclusive upper bound for a `timestamptz` filter: the start of the Singapore
 * day after `ymd`, so the whole of `ymd` in Singapore time is included.
 */
export function sgtNextDayStartIso(ymd: string): string {
  if (!YMD.test(ymd)) throw new RangeError(`sgtNextDayStartIso: expected YYYY-MM-DD, got ${ymd}`);
  return `${nextYmd(ymd)}T00:00:00${SGT_OFFSET}`;
}

/**
 * Singapore calendar date (YYYY-MM-DD) of a stored value. A bare date is
 * already a calendar date and is kept as is; a timestamp is converted to
 * Singapore time, so 07:00 SGT on the 1st (23:00 UTC the day before) stays
 * on the 1st. A timestamp with no zone is read as UTC, as Postgres stores
 * `timestamptz`. Returns null for a value that isn't a date.
 */
export function sgtYmdOfStored(value: string): string | null {
  const s = String(value ?? "").trim();
  if (BARE_DATE.test(s)) return s.length === 10 ? s : null;
  if (!/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(s)) return null;
  const d = new Date(HAS_ZONE.test(s) ? s : `${s}Z`);
  if (Number.isNaN(d.getTime())) return null;
  return sgtTodayYmd(d);
}

/** Singapore year-month (YYYY-MM) of a stored date or timestamp; see sgtYmdOfStored. */
export function sgtYmOfStored(value: string): string | null {
  const s = String(value ?? "").trim();
  if (/^\d{4}-\d{2}$/.test(s)) return s;
  return sgtYmdOfStored(s)?.slice(0, 7) ?? null;
}
