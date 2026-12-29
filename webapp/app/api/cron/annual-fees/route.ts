import { apiError } from "@/lib/api/api-error";
import { NextResponse } from "next/server";
import { withRequestId } from "@/lib/api/with-request-id";
import { runAnnualFeeReminders } from "@/lib/jobs/annual-fees";
import { verifyCronSecret } from "@/lib/jobs/cron-auth";
import { logServerError } from "@/lib/observability/server-error";
import { createAdminClient } from "@/lib/supabase/admin";
import { getTelegramBotToken } from "@/lib/telegram/config";
import { sgtTodayYmd } from "@/lib/time/sgt";

export const maxDuration = 60;

/**
 * Daily annual fee reminders by Telegram (Vercel Cron, 01:00 UTC = 9am Singapore).
 *
 * Authenticated by `Authorization: Bearer $CRON_SECRET`; uses the service-role client. Safe to
 * run again the same day: each reminder is marked before it is sent. A failed send is unmarked
 * and tried again the next day, and the run answers 500 and writes a `server_error` line.
 */
export const GET = withRequestId(async function GET(req: Request) {
  const auth = verifyCronSecret(req);
  if (auth === "unconfigured") {
    return NextResponse.json({ error: "CRON_SECRET is not configured" }, { status: 503 });
  }
  if (auth !== "ok") return new NextResponse("Unauthorized", { status: 401 });
  if (!getTelegramBotToken()) {
    return NextResponse.json({ error: "TELEGRAM_BOT_TOKEN is not configured" }, { status: 503 });
  }
  const admin = createAdminClient();
  if (!admin) {
    return NextResponse.json({ error: "SUPABASE_SERVICE_ROLE_KEY is not configured" }, { status: 503 });
  }

  try {
    const summary = await runAnnualFeeReminders(admin, sgtTodayYmd());
    if (summary.failedUsers > 0) {
      logServerError({
        scope: "cron/annual-fees",
        message: "Annual fee reminders failed for some users; see failedUsers in the cron log",
      });
      return NextResponse.json(
        { ok: false, error: "Annual fee reminders finished with failures", ...summary },
        { status: 500 }
      );
    }
    console.info("[cron/annual-fees] done", summary);
    return NextResponse.json({ ok: true, ...summary });
  } catch (e) {
    console.error("[cron/annual-fees] failed", e instanceof Error ? e.message : e);
    return apiError("api/cron/annual-fees", e, { fallback: "Annual fee reminders failed" });
  }
});
